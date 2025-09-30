// Swing tracking state
let isTracking = false;
let startTime = null;
let swingCount = 0;
let maxAcceleration = 0;
let accelerationHistory = [];
let lastPeakTime = 0;
let sessionData = {
    duration: 0,
    totalSwings: 0,
    avgSpeed: 0,
    maxIntensity: 0
};

// GPS-based swing detection
let gpsWatchId = null;
let centerPosition = null; // Calibrated center point of swing
let positionHistory = [];
let lastDistanceFromCenter = 0;
let swingState = 'center'; // 'center', 'forward', 'backward'
let maxDistanceThisSwing = 0;
let isCalibrating = true;
let calibrationPositions = [];

// Motion detection variables - improved tracking
let lastAcceleration = 0;
let swingDirection = 0; // -1 for backward, 1 for forward, 0 for neutral
let peakDetectionWindow = [];
let isInSwing = false;
let baselineAcceleration = 0;
let calibrationSamples = [];
let isCalibrated = false;
let lastSwingDirection = 0; // Track the last detected swing direction
let motionHistory = []; // Store detailed motion data for analysis
let noiseThreshold = 2.5; // Minimum intensity to consider as intentional motion

// Screen management
const screens = {
    start: document.getElementById('startScreen'),
    tracking: document.getElementById('trackingScreen'),
    results: document.getElementById('resultsScreen')
};

function showScreen(screenName) {
    Object.values(screens).forEach(screen => screen.classList.remove('active'));
    screens[screenName].classList.add('active');
}

// Start tracking
document.getElementById('startBtn').addEventListener('click', async () => {
    // Request motion permission
    if (typeof DeviceMotionEvent.requestPermission === 'function') {
        const permission = await DeviceMotionEvent.requestPermission();
        if (permission !== 'granted') {
            alert('Motion permission is required to track your swings!');
            return;
        }
    }
    
    // Request geolocation permission
    if (!navigator.geolocation) {
        alert('GPS is not supported on your device!');
        return;
    }
    
    startTracking();
});

function startTracking() {
    isTracking = true;
    startTime = Date.now();
    swingCount = 0;
    maxAcceleration = 0;
    accelerationHistory = [];
    motionHistory = [];
    positionHistory = [];
    centerPosition = null;
    isCalibrating = true;
    calibrationPositions = [];
    swingState = 'center';
    lastDistanceFromCenter = 0;
    maxDistanceThisSwing = 0;
    isCalibrated = false;
    calibrationSamples = [];
    baselineAcceleration = 0;
    lastPeakTime = Date.now();
    lastSwingDirection = 0;
    noiseThreshold = 2.5;
    
    showScreen('tracking');
    
    // Start GPS tracking with high accuracy
    gpsWatchId = navigator.geolocation.watchPosition(
        handlePosition,
        (error) => {
            console.error('GPS error:', error);
        },
        {
            enableHighAccuracy: true,
            maximumAge: 0,
            timeout: 5000
        }
    );
    
    // Start motion listener (for acceleration data)
    window.addEventListener('devicemotion', handleMotion);
    
    // Update timer
    updateTimer();
}

function handlePosition(position) {
    if (!isTracking) return;
    
    const { latitude, longitude, accuracy } = position.coords;
    
    // Only use high-accuracy readings (within 20 meters)
    if (accuracy > 20) {
        console.log('Low GPS accuracy, skipping:', accuracy);
        return;
    }
    
    const now = Date.now();
    
    // Calibration phase - establish center point of swing
    if (isCalibrating) {
        calibrationPositions.push({ latitude, longitude, timestamp: now });
        
        // Calibrate for 3 seconds to get a good center point
        if (calibrationPositions.length >= 5 && (now - calibrationPositions[0].timestamp) > 3000) {
            // Average all calibration positions to get center
            centerPosition = {
                latitude: calibrationPositions.reduce((sum, p) => sum + p.latitude, 0) / calibrationPositions.length,
                longitude: calibrationPositions.reduce((sum, p) => sum + p.longitude, 0) / calibrationPositions.length
            };
            isCalibrating = false;
            console.log('Center calibrated:', centerPosition);
        }
        return;
    }
    
    // Calculate distance from center using Haversine formula
    const distanceFromCenter = calculateDistance(
        centerPosition.latitude,
        centerPosition.longitude,
        latitude,
        longitude
    );
    
    // Store position history
    positionHistory.push({
        latitude,
        longitude,
        distanceFromCenter,
        timestamp: now,
        accuracy
    });
    
    // Keep only last 20 positions
    if (positionHistory.length > 20) {
        positionHistory.shift();
    }
    
    // Track maximum distance this swing (for intensity)
    if (distanceFromCenter > maxDistanceThisSwing) {
        maxDistanceThisSwing = distanceFromCenter;
    }
    
    // Detect swing state transitions
    const DISTANCE_THRESHOLD = 1.5; // meters - minimum distance to count as "away from center"
    const MIN_SWING_INTERVAL = 1000; // ms - minimum time between swing counts
    
    const timeSinceLastSwing = now - lastPeakTime;
    
    // Determine current state based on distance
    let currentState = swingState;
    
    if (distanceFromCenter < DISTANCE_THRESHOLD) {
        currentState = 'center';
    } else if (distanceFromCenter >= DISTANCE_THRESHOLD) {
        // Determine direction based on movement trend
        if (positionHistory.length >= 3) {
            const recent = positionHistory.slice(-3);
            const isMovingAway = recent[2].distanceFromCenter > recent[0].distanceFromCenter;
            
            if (isMovingAway && swingState === 'center') {
                // Just left center, going forward or backward
                currentState = lastDistanceFromCenter >= 0 ? 'forward' : 'backward';
            }
        }
    }
    
    // Count swing when returning to center from forward or backward position
    if (currentState === 'center' && 
        (swingState === 'forward' || swingState === 'backward') && 
        timeSinceLastSwing > MIN_SWING_INTERVAL) {
        
        swingCount++;
        lastPeakTime = now;
        
        // Update max height based on how far they swung
        const swingIntensity = Math.round(maxDistanceThisSwing * 10); // Convert meters to display value
        if (swingIntensity > maxAcceleration) {
            maxAcceleration = swingIntensity;
            document.getElementById('maxHeight').textContent = maxAcceleration;
        }
        
        document.getElementById('swingCount').textContent = swingCount;
        
        console.log('SWING DETECTED!', {
            state: swingState,
            maxDistance: maxDistanceThisSwing.toFixed(2) + 'm',
            intensity: swingIntensity
        });
        
        // Reset for next swing
        maxDistanceThisSwing = 0;
        
        // Vibration feedback
        if (navigator.vibrate) {
            navigator.vibrate(50);
        }
    }
    
    // Update state
    swingState = currentState;
    lastDistanceFromCenter = distanceFromCenter;
}

// Calculate distance between two GPS coordinates in meters
function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371e3; // Earth's radius in meters
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;

    const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ/2) * Math.sin(Δλ/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

    return R * c; // Distance in meters
}

function handleMotion(event) {
    if (!isTracking || isCalibrating) return;
    
    const acc = event.accelerationIncludingGravity;
    const rotation = event.rotationRate;
    
    if (!acc) return;
    
    const x = acc.x || 0;
    const y = acc.y || 0;
    const z = acc.z || 0;
    
    // Calculate total acceleration magnitude
    const totalAcceleration = Math.sqrt(x * x + y * y + z * z);
    
    // Get rotation data
    const alpha = rotation ? (rotation.alpha || 0) : 0;
    const beta = rotation ? (rotation.beta || 0) : 0;
    const gamma = rotation ? (rotation.gamma || 0) : 0;
    const rotationMagnitude = Math.sqrt(alpha * alpha + beta * beta + gamma * gamma);
    
    // Store for general intensity tracking
    const now = Date.now();
    motionHistory.push({
        timestamp: now,
        acceleration: totalAcceleration,
        rotation: rotationMagnitude
    });
    
    // Keep only last 2 seconds
    motionHistory = motionHistory.filter(m => now - m.timestamp < 2000);
    
    // Calculate smoothed values for display purposes only
    const recentMotion = motionHistory.slice(-10);
    const smoothedAcceleration = recentMotion.reduce((sum, m) => sum + m.acceleration, 0) / recentMotion.length;
    
    accelerationHistory.push(smoothedAcceleration);
    if (accelerationHistory.length > 30) accelerationHistory.shift();
}

function updateTimer() {
    if (!isTracking) return;
    
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    const minutes = Math.floor(elapsed / 60);
    const seconds = elapsed % 60;
    document.querySelector('.tracking-time').textContent = 
        `${minutes}:${seconds.toString().padStart(2, '0')}`;
    
    requestAnimationFrame(updateTimer);
}

// Stop tracking
document.getElementById('stopBtn').addEventListener('click', () => {
    stopTracking();
});

function stopTracking() {
    isTracking = false;
    window.removeEventListener('devicemotion', handleMotion);
    
    // Stop GPS tracking
    if (gpsWatchId !== null) {
        navigator.geolocation.clearWatch(gpsWatchId);
        gpsWatchId = null;
    }
    
    // Calculate session stats
    const duration = Math.floor((Date.now() - startTime) / 1000);
    const avgAcceleration = accelerationHistory.reduce((a, b) => a + b, 0) / accelerationHistory.length || 0;
    
    sessionData = {
        duration,
        totalSwings: swingCount,
        avgSpeed: Math.round(avgAcceleration),
        maxIntensity: Math.round(maxAcceleration)
    };
    
    showResults();
}

async function showResults() {
    showScreen('results');
    
    // Display stats
    const minutes = Math.floor(sessionData.duration / 60);
    const seconds = sessionData.duration % 60;
    document.getElementById('totalTime').textContent = 
        `${minutes}:${seconds.toString().padStart(2, '0')}`;
    document.getElementById('totalSwings').textContent = sessionData.totalSwings;
    document.getElementById('avgSpeed').textContent = sessionData.avgSpeed;
    document.getElementById('maxIntensity').textContent = sessionData.maxIntensity;
    
    // Generate achievement
    await generateAchievement();
}

async function generateAchievement() {
    const { totalSwings, maxIntensity, duration } = sessionData;
    
    // Determine achievement type and description
    let achievementType, description, prompt;
    
    if (totalSwings > 50) {
        achievementType = "Swing Master";
        description = `You completed ${totalSwings} swings! Your dedication to the swing is unmatched.`;
        prompt = "abstract flowing waves of energy, vibrant colors, dynamic motion, ethereal and fluid";
    } else if (maxIntensity > 30) {
        achievementType = "Sky Chaser";
        description = `You reached incredible heights with intensity ${maxIntensity}! You touched the sky!`;
        prompt = "soaring through clouds, birds in flight, bright sky, sense of freedom and elevation, dreamy";
    } else if (duration > 180) {
        achievementType = "Zen Swinger";
        description = `You swung for ${Math.floor(duration / 60)} minutes. Pure meditation in motion.`;
        prompt = "peaceful zen garden, flowing water, serene atmosphere, calm and tranquil, balanced composition";
    } else {
        achievementType = "Free Spirit";
        description = "Every swing is a moment of joy. You embraced the freedom of flight!";
        prompt = "playful abstract shapes, joyful colors, sense of movement and happiness, light and airy";
    }
    
    document.getElementById('achievementDesc').textContent = description;
    
    // Generate image
    try {
        const result = await websim.imageGen({
            prompt: prompt,
            aspect_ratio: "1:1"
        });
        
        const container = document.getElementById('imageContainer');
        container.classList.remove('loading');
        container.innerHTML = `<img src="${result.url}" alt="${achievementType}">`;
    } catch (error) {
        console.error('Image generation failed:', error);
        document.getElementById('imageContainer').innerHTML = 
            '<p>Achievement unlocked! ✨</p>';
    }
}

// Restart
document.getElementById('restartBtn').addEventListener('click', () => {
    showScreen('start');
});
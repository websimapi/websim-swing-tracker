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

// GPS-based swing detection with improved calibration
let gpsWatchId = null;
let centerPosition = null; // Calibrated center point of swing
let positionHistory = [];
let lastSide = null; // 'left', 'right', or null
let maxDistanceThisSwing = 0;
let isCalibrating = true;
let calibrationPositions = [];
let calibrationStartTime = null;
const CALIBRATION_DURATION = 5000; // 5 seconds of staying still
const CALIBRATION_STABILITY_THRESHOLD = 1.0; // meters - must stay within this radius
const SWING_THRESHOLD = 2.5; // meters - must move this far from center to count
const CENTER_THRESHOLD = 1.5; // meters - this close counts as "at center"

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
    startTime = null; // Don't start timer until calibration complete
    swingCount = 0;
    maxAcceleration = 0;
    accelerationHistory = [];
    motionHistory = [];
    positionHistory = [];
    centerPosition = null;
    isCalibrating = true;
    calibrationPositions = [];
    calibrationStartTime = null;
    lastSide = null;
    maxDistanceThisSwing = 0;
    lastPeakTime = 0;
    
    showScreen('tracking');
    
    // Update UI to show calibration
    document.querySelector('.tracking-container h2').textContent = 'Calibrating...';
    document.querySelector('.tracking-time').textContent = 'Stand still at center';
    document.getElementById('swingCount').textContent = '0';
    document.getElementById('maxHeight').textContent = '0';
    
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
    
    // Update timer (will start after calibration)
    updateTimer();
}

function handlePosition(position) {
    if (!isTracking) return;
    
    const { latitude, longitude, accuracy } = position.coords;
    
    // Only use high-accuracy readings (within 15 meters)
    if (accuracy > 15) {
        console.log('Low GPS accuracy, skipping:', accuracy);
        return;
    }
    
    const now = Date.now();
    
    // Calibration phase - establish center point of swing by staying still
    if (isCalibrating) {
        calibrationPositions.push({ latitude, longitude, timestamp: now });
        
        // Check if we have enough samples
        if (calibrationPositions.length >= 3) {
            // Calculate if all positions are stable (close together)
            const avgLat = calibrationPositions.reduce((sum, p) => sum + p.latitude, 0) / calibrationPositions.length;
            const avgLon = calibrationPositions.reduce((sum, p) => sum + p.longitude, 0) / calibrationPositions.length;
            
            // Check if all points are within stability threshold
            const allStable = calibrationPositions.every(pos => {
                const dist = calculateDistance(avgLat, avgLon, pos.latitude, pos.longitude);
                return dist < CALIBRATION_STABILITY_THRESHOLD;
            });
            
            if (allStable) {
                if (!calibrationStartTime) {
                    calibrationStartTime = now;
                }
                
                // Update calibration progress
                const elapsed = now - calibrationStartTime;
                const remaining = Math.ceil((CALIBRATION_DURATION - elapsed) / 1000);
                if (remaining > 0) {
                    document.querySelector('.tracking-time').textContent = `Hold still... ${remaining}s`;
                }
                
                // If we've been stable long enough, calibration is complete
                if (elapsed >= CALIBRATION_DURATION) {
                    centerPosition = {
                        latitude: avgLat,
                        longitude: avgLon
                    };
                    isCalibrating = false;
                    startTime = now; // Start timing now
                    lastSide = null;
                    
                    // Update UI
                    document.querySelector('.tracking-container h2').textContent = 'Tracking...';
                    document.querySelector('.tracking-time').textContent = '0:00';
                    
                    console.log('✅ Center calibrated:', centerPosition);
                    
                    // Vibration feedback
                    if (navigator.vibrate) {
                        navigator.vibrate([100, 50, 100]);
                    }
                }
            } else {
                // Not stable, reset calibration
                calibrationStartTime = null;
                calibrationPositions = calibrationPositions.slice(-3); // Keep only recent positions
                document.querySelector('.tracking-time').textContent = 'Keep still...';
            }
        }
        return;
    }
    
    // Calculate distance from center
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
    
    // Determine which side of center we're on
    let currentSide = null;
    
    if (distanceFromCenter >= CENTER_THRESHOLD) {
        // We're away from center - determine which side
        // Use velocity/direction to determine side
        if (positionHistory.length >= 2) {
            const prev = positionHistory[positionHistory.length - 2];
            const latDiff = latitude - centerPosition.latitude;
            const lonDiff = longitude - centerPosition.longitude;
            
            // Simple side determination based on dominant direction
            if (Math.abs(latDiff) > Math.abs(lonDiff)) {
                currentSide = latDiff > 0 ? 'north' : 'south';
            } else {
                currentSide = lonDiff > 0 ? 'east' : 'west';
            }
        }
    }
    
    // Count swing when:
    // 1. We were on one side (away from center)
    // 2. We moved through center (close to center now)
    // 3. We moved far enough away to count as a real swing
    const MIN_SWING_INTERVAL = 800; // ms
    const timeSinceLastSwing = now - lastPeakTime;
    
    if (lastSide !== null && // We were away from center
        currentSide === null && // We're now at center
        maxDistanceThisSwing >= SWING_THRESHOLD && // We moved far enough
        timeSinceLastSwing > MIN_SWING_INTERVAL) { // Enough time has passed
        
        swingCount++;
        lastPeakTime = now;
        
        // Update max height based on how far they swung
        const swingIntensity = Math.round(maxDistanceThisSwing * 10);
        if (swingIntensity > maxAcceleration) {
            maxAcceleration = swingIntensity;
            document.getElementById('maxHeight').textContent = maxAcceleration;
        }
        
        document.getElementById('swingCount').textContent = swingCount;
        
        console.log('✨ SWING DETECTED!', {
            fromSide: lastSide,
            maxDistance: maxDistanceThisSwing.toFixed(2) + 'm',
            intensity: swingIntensity,
            count: swingCount
        });
        
        // Reset for next swing
        maxDistanceThisSwing = 0;
        
        // Vibration feedback
        if (navigator.vibrate) {
            navigator.vibrate(50);
        }
    }
    
    // Update side tracking
    if (currentSide !== null) {
        lastSide = currentSide;
    }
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
    
    // Only show timer after calibration
    if (!isCalibrating && startTime) {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        const minutes = Math.floor(elapsed / 60);
        const seconds = elapsed % 60;
        document.querySelector('.tracking-time').textContent = 
            `${minutes}:${seconds.toString().padStart(2, '0')}`;
    }
    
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
// Swing tracking state - ENHANCED WITH GPS AND ARC ANALYSIS
let isTracking = false;
let startTime = null;
let swingCount = 0;
let maxIntensity = 0;
let maxHeight = 0;
let sessionData = {};

// GPS and position tracking
let gpsWatchId = null;
let baselinePosition = null; // Calibrated starting position
let positionHistory = [];
let validPositions = []; // GPS positions after outlier filtering
const MAX_POSITION_HISTORY = 20;
const GPS_OUTLIER_THRESHOLD = 10; // meters - positions beyond this are likely errors
const GPS_ACCURACY_THRESHOLD = 20; // meters - ignore low accuracy readings

// Enhanced accelerometer tracking with arc analysis
let lastAccelerationDirection = 0;
let currentAcceleration = 0;
let smoothedAcceleration = 0;
let accelerationHistory = [];
let currentVelocity = 0;
let velocityHistory = [];
let positionEstimate = { x: 0, y: 0, z: 0 }; // Estimated position from accelerometer
let lastMotionTime = Date.now();

// Arc detection state
let currentArc = {
    startTime: 0,
    peakAcceleration: 0,
    minAcceleration: 0,
    totalDisplacement: 0,
    directionChanges: 0,
    startDirection: 0
};
let arcHistory = [];

// Tuned parameters for better swing detection
const SMOOTHING_FACTOR = 0.3;
const NOISE_FILTER = 0.25; // Lower for gentler movements
const VELOCITY_THRESHOLD = 0.12;
const VELOCITY_DECAY = 0.92;
const MIN_SWING_INTERVAL = 350; // ms
const MIN_ARC_MAGNITUDE = 1.2; // m/s² - minimum for small swings
const DIRECTION_CHANGE_THRESHOLD = 0.8; // m/s²
let lastSwingTime = 0;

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
    
    startTracking();
});

function startTracking() {
    isTracking = true;
    startTime = Date.now();
    swingCount = 0;
    maxIntensity = 0;
    maxHeight = 0;
    lastAccelerationDirection = 0;
    smoothedAcceleration = 0;
    accelerationHistory = [];
    velocityHistory = [];
    positionHistory = [];
    validPositions = [];
    baselinePosition = null;
    positionEstimate = { x: 0, y: 0, z: 0 };
    lastSwingTime = 0;
    currentArc = {
        startTime: Date.now(),
        peakAcceleration: 0,
        minAcceleration: 0,
        totalDisplacement: 0,
        directionChanges: 0,
        startDirection: 0
    };
    arcHistory = [];
    
    showScreen('tracking');
    
    document.getElementById('swingCount').textContent = '0';
    updateHeightDisplay(0);
    updateLiveStats();
    
    // Start motion listener
    window.addEventListener('devicemotion', handleMotion);
    
    // Start GPS tracking for position calibration
    if (navigator.geolocation) {
        gpsWatchId = navigator.geolocation.watchPosition(
            handleGPSUpdate,
            handleGPSError,
            {
                enableHighAccuracy: true,
                maximumAge: 1000,
                timeout: 5000
            }
        );
    }
    
    // Update timer
    updateTimer();
}

function handleGPSUpdate(position) {
    if (!isTracking) return;
    
    const { latitude, longitude, accuracy } = position.coords;
    
    // Ignore low accuracy readings
    if (accuracy > GPS_ACCURACY_THRESHOLD) {
        console.log('GPS accuracy too low:', accuracy);
        return;
    }
    
    const newPosition = { latitude, longitude, accuracy, timestamp: Date.now() };
    
    // Set baseline position if this is first good reading
    if (!baselinePosition) {
        baselinePosition = { latitude, longitude };
        validPositions.push(newPosition);
        console.log('📍 Baseline position set:', baselinePosition);
        return;
    }
    
    // Calculate distance from baseline
    const distance = calculateDistance(
        baselinePosition.latitude,
        baselinePosition.longitude,
        latitude,
        longitude
    );
    
    // Filter outliers - positions too far from baseline are GPS errors
    if (distance > GPS_OUTLIER_THRESHOLD) {
        console.log('🚫 GPS outlier filtered:', distance.toFixed(2), 'm from baseline');
        return;
    }
    
    // Valid position - add to history
    positionHistory.push(newPosition);
    validPositions.push(newPosition);
    
    if (positionHistory.length > MAX_POSITION_HISTORY) {
        positionHistory.shift();
    }
    
    console.log('✅ Valid GPS:', distance.toFixed(2), 'm from baseline, accuracy:', accuracy.toFixed(1), 'm');
}

function handleGPSError(error) {
    console.log('GPS error:', error.message);
}

function calculateDistance(lat1, lon1, lat2, lon2) {
    // Haversine formula for distance between two GPS coordinates
    const R = 6371e3; // Earth radius in meters
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;
    
    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    
    return R * c; // Distance in meters
}

function handleMotion(event) {
    if (!isTracking) return;
    
    const acc = event.accelerationIncludingGravity;
    if (!acc) return;
    
    const currentTime = Date.now();
    const dt = Math.min((currentTime - lastMotionTime) / 1000, 0.1);
    lastMotionTime = currentTime;
    
    // Use Y-axis as primary swing direction
    const y = acc.y || 0;
    
    // Smooth the acceleration
    smoothedAcceleration = SMOOTHING_FACTOR * y + (1 - SMOOTHING_FACTOR) * smoothedAcceleration;
    
    // Filter noise
    if (Math.abs(smoothedAcceleration) < NOISE_FILTER) {
        currentAcceleration = 0;
    } else {
        currentAcceleration = smoothedAcceleration;
    }
    
    // Calculate velocity
    if (Math.abs(currentAcceleration) > NOISE_FILTER) {
        currentVelocity = currentVelocity + (currentAcceleration * dt);
    }
    
    currentVelocity = currentVelocity * VELOCITY_DECAY;
    
    if (Math.abs(currentVelocity) < VELOCITY_THRESHOLD) {
        currentVelocity = 0;
    }
    
    // Track position estimate from accelerometer (double integration)
    if (Math.abs(currentVelocity) > VELOCITY_THRESHOLD) {
        positionEstimate.y += currentVelocity * dt;
    }
    
    // Store non-zero velocities
    if (Math.abs(currentVelocity) > VELOCITY_THRESHOLD) {
        velocityHistory.push(Math.abs(currentVelocity));
        if (velocityHistory.length > 50) velocityHistory.shift();
    }
    
    // Arc analysis - track the current swing arc
    if (currentAcceleration > currentArc.peakAcceleration) {
        currentArc.peakAcceleration = currentAcceleration;
    }
    if (currentAcceleration < currentArc.minAcceleration) {
        currentArc.minAcceleration = currentAcceleration;
    }
    
    currentArc.totalDisplacement = Math.abs(positionEstimate.y);
    
    // Determine direction
    let currentDirection = 0;
    if (currentAcceleration > DIRECTION_CHANGE_THRESHOLD) {
        currentDirection = 1;
    } else if (currentAcceleration < -DIRECTION_CHANGE_THRESHOLD) {
        currentDirection = -1;
    }
    
    // Track direction changes within the arc
    if (currentDirection !== 0 && currentArc.startDirection === 0) {
        currentArc.startDirection = currentDirection;
    }
    if (currentDirection !== 0 && 
        lastAccelerationDirection !== 0 && 
        currentDirection !== lastAccelerationDirection) {
        currentArc.directionChanges++;
    }
    
    // Calculate arc magnitude (how big was this swing?)
    const arcMagnitude = Math.abs(currentArc.peakAcceleration - currentArc.minAcceleration);
    const arcDuration = currentTime - currentArc.startTime;
    
    // Combine accelerometer data with GPS validation
    let gpsConfidence = 0;
    if (validPositions.length >= 2) {
        // Check if GPS shows we're staying near baseline (as expected for swinging)
        const recentGPS = validPositions.slice(-5);
        const avgDistance = recentGPS.reduce((sum, pos) => {
            return sum + calculateDistance(
                baselinePosition.latitude,
                baselinePosition.longitude,
                pos.latitude,
                pos.longitude
            );
        }, 0) / recentGPS.length;
        
        // Higher confidence if we're staying close to baseline
        gpsConfidence = avgDistance < 3 ? 1.0 : avgDistance < 5 ? 0.7 : 0.4;
    }
    
    // Detect swing completion with enhanced criteria
    const shouldCountSwing = (
        currentDirection !== 0 &&
        lastAccelerationDirection !== 0 &&
        currentDirection !== lastAccelerationDirection &&
        currentTime - lastSwingTime > MIN_SWING_INTERVAL &&
        arcMagnitude > MIN_ARC_MAGNITUDE && // Lower threshold for small swings
        arcDuration > 200 && // Minimum arc duration
        (gpsConfidence > 0.5 || validPositions.length < 2) // GPS confirms or not yet available
    );
    
    if (shouldCountSwing) {
        swingCount++;
        lastSwingTime = currentTime;
        
        // Store arc data
        arcHistory.push({
            magnitude: arcMagnitude,
            duration: arcDuration,
            displacement: currentArc.totalDisplacement,
            directionChanges: currentArc.directionChanges,
            gpsConfidence: gpsConfidence
        });
        
        // Reset arc tracking
        currentArc = {
            startTime: currentTime,
            peakAcceleration: currentAcceleration,
            minAcceleration: currentAcceleration,
            totalDisplacement: 0,
            directionChanges: 0,
            startDirection: currentDirection
        };
        
        // Reset position estimate for next arc
        positionEstimate.y = 0;
        
        // Update UI
        const swingCountEl = document.getElementById('swingCount');
        swingCountEl.textContent = swingCount;
        swingCountEl.closest('.stat-card-live')?.classList.add('pulse');
        setTimeout(() => {
            swingCountEl.closest('.stat-card-live')?.classList.remove('pulse');
        }, 300);
        
        console.log('🎯 SWING DETECTED!', {
            count: swingCount,
            arcMagnitude: arcMagnitude.toFixed(2),
            duration: arcDuration,
            gpsConfidence: (gpsConfidence * 100).toFixed(0) + '%',
            displacement: currentArc.totalDisplacement.toFixed(2)
        });
        
        // Track intensity
        const intensity = Math.abs(currentAcceleration);
        if (intensity > maxIntensity) {
            maxIntensity = intensity;
            maxHeight = (intensity * intensity) / (2 * 9.8);
            updateHeightDisplay(maxHeight);
        }
        
        // Feedback
        const ding = new Audio('ding.mp3');
        ding.play().catch(err => console.log('Audio play failed:', err));
        
        if (navigator.vibrate) {
            navigator.vibrate(50);
        }
    }
    
    // Update direction tracking
    if (currentDirection !== 0) {
        lastAccelerationDirection = currentDirection;
    }
    
    // Store acceleration history
    accelerationHistory.push(Math.abs(currentAcceleration));
    if (accelerationHistory.length > 100) accelerationHistory.shift();
    
    updateLiveStats();
}

function updateHeightDisplay(heightInMeters) {
    const locale = navigator.language || 'en-US';
    const isUS = locale.startsWith('en-US') || locale.startsWith('en-us');
    
    if (isUS) {
        // Convert to feet (1 meter = 3.28084 feet)
        const feet = heightInMeters * 3.28084;
        document.getElementById('maxHeight').textContent = `${feet.toFixed(1)} ft`;
    } else {
        // Keep in meters
        document.getElementById('maxHeight').textContent = `${heightInMeters.toFixed(1)} m`;
    }
}

function updateLiveStats() {
    if (!isTracking) return;
    
    // Determine locale for speed units
    const locale = navigator.language || 'en-US';
    const isUS = locale.startsWith('en-US') || locale.startsWith('en-us');
    
    // Current speed (convert m/s to mph or kph)
    const speedMps = Math.abs(currentVelocity);
    let speedDisplay;
    
    if (speedMps < VELOCITY_THRESHOLD) {
        speedDisplay = '0';
    } else if (isUS) {
        // Convert to mph: 1 m/s = 2.23694 mph
        const mph = speedMps * 2.23694;
        speedDisplay = mph.toFixed(1);
    } else {
        // Convert to kph: 1 m/s = 3.6 kph
        const kph = speedMps * 3.6;
        speedDisplay = kph.toFixed(1);
    }
    
    const speedUnit = isUS ? ' mph' : ' kph';
    document.getElementById('currentSpeed').textContent = speedDisplay + (speedMps < VELOCITY_THRESHOLD ? '' : speedUnit);
    
    // Average speed - only from non-zero velocities
    let avgSpeedDisplay = '0';
    if (velocityHistory.length > 0) {
        const avgVelocity = velocityHistory.reduce((a, b) => a + b, 0) / velocityHistory.length;
        
        if (isUS) {
            avgSpeedDisplay = (avgVelocity * 2.23694).toFixed(1);
        } else {
            avgSpeedDisplay = (avgVelocity * 3.6).toFixed(1);
        }
        document.getElementById('avgSpeedLive').textContent = avgSpeedDisplay + speedUnit;
    } else {
        document.getElementById('avgSpeedLive').textContent = '0';
    }
    
    // Peak intensity
    document.getElementById('peakIntensity').textContent = Math.round(maxIntensity * 10);
    
    // Swing rate (swings per minute)
    const elapsedMinutes = (Date.now() - startTime) / 60000;
    const swingRate = elapsedMinutes > 0 ? Math.round(swingCount / elapsedMinutes) : 0;
    document.getElementById('swingRate').textContent = `${swingRate}/min`;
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
    
    // Calculate average from stored velocities
    let avgSpeed = '0';
    if (velocityHistory.length > 0) {
        const avgVelocity = velocityHistory.reduce((a, b) => a + b, 0) / velocityHistory.length;
        
        const locale = navigator.language || 'en-US';
        const isUS = locale.startsWith('en-US') || locale.startsWith('en-us');
        
        if (isUS) {
            avgSpeed = (avgVelocity * 2.23694).toFixed(1) + ' mph';
        } else {
            avgSpeed = (avgVelocity * 3.6).toFixed(1) + ' kph';
        }
    } else {
        const locale = navigator.language || 'en-US';
        const isUS = locale.startsWith('en-US') || locale.startsWith('en-us');
        avgSpeed = '0' + (isUS ? ' mph' : ' kph');
    }
    
    sessionData = {
        duration,
        totalSwings: swingCount,
        avgSpeed: avgSpeed,
        maxIntensity: Math.round(maxIntensity * 10),
        gpsDataPoints: validPositions.length,
        arcData: arcHistory
    };
    
    console.log('📊 Session Summary:', {
        swings: swingCount,
        validGPSPoints: validPositions.length,
        arcsRecorded: arcHistory.length
    });
    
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
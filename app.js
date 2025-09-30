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
const CALIBRATION_STABILITY_THRESHOLD = 2.0; // meters - must stay within this radius
const SWING_THRESHOLD = 3.0; // meters - must move this far from center to count
const CENTER_THRESHOLD = 2.0; // meters - this close counts as "at center"
const MIN_SWING_INTERVAL = 1000; // ms between swings
const MIN_VELOCITY = 0.5; // m/s - minimum velocity to count as movement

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
let movementPhase = 'unknown'; // 'approaching_center', 'at_center', 'leaving_center', 'away'
let lastCenterCrossing = 0;
let velocityHistory = [];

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
    
    // Only use high-accuracy readings (within 20 meters)
    if (accuracy > 20) {
        console.log('Low GPS accuracy, skipping:', accuracy);
        return;
    }
    
    const now = Date.now();
    
    // Calibration phase - establish center point of swing by staying still
    if (isCalibrating) {
        calibrationPositions.push({ latitude, longitude, timestamp: now });
        
        // Check if we have enough samples
        if (calibrationPositions.length >= 5) {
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
                    movementPhase = 'unknown';
                    lastCenterCrossing = now;
                    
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
                calibrationPositions = calibrationPositions.slice(-5); // Keep only recent positions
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
    
    // Calculate velocity if we have previous position
    let velocity = 0;
    let velocityVector = { lat: 0, lon: 0 };
    let isMovingTowardCenter = false;
    
    if (positionHistory.length > 0) {
        const prev = positionHistory[positionHistory.length - 1];
        const timeDiff = (now - prev.timestamp) / 1000; // seconds
        
        if (timeDiff > 0) {
            const latDiff = latitude - prev.latitude;
            const lonDiff = longitude - prev.longitude;
            const distance = calculateDistance(prev.latitude, prev.longitude, latitude, longitude);
            velocity = distance / timeDiff; // m/s
            
            // Calculate direction vector toward/away from center
            const centerLatDiff = centerPosition.latitude - latitude;
            const centerLonDiff = centerPosition.longitude - longitude;
            const prevCenterLatDiff = centerPosition.latitude - prev.latitude;
            const prevCenterLonDiff = centerPosition.longitude - prev.longitude;
            
            const prevDistanceFromCenter = prev.distanceFromCenter;
            isMovingTowardCenter = distanceFromCenter < prevDistanceFromCenter;
            
            velocityVector = { lat: latDiff / timeDiff, lon: lonDiff / timeDiff };
        }
    }
    
    // Store position history with velocity
    positionHistory.push({
        latitude,
        longitude,
        distanceFromCenter,
        timestamp: now,
        accuracy,
        velocity,
        isMovingTowardCenter
    });
    
    // Keep only last 30 positions (about 15 seconds of data)
    if (positionHistory.length > 30) {
        positionHistory.shift();
    }
    
    velocityHistory.push({ velocity, timestamp: now });
    if (velocityHistory.length > 20) velocityHistory.shift();
    
    // Track maximum distance this swing (for intensity)
    if (distanceFromCenter > maxDistanceThisSwing) {
        maxDistanceThisSwing = distanceFromCenter;
    }
    
    // Determine movement phase and detect center crossings
    const prevPhase = movementPhase;
    
    if (distanceFromCenter <= CENTER_THRESHOLD) {
        movementPhase = 'at_center';
    } else if (isMovingTowardCenter) {
        movementPhase = 'approaching_center';
    } else {
        movementPhase = 'leaving_center';
    }
    
    // Detect center crossing: was approaching/at center, now leaving, with sufficient velocity
    const timeSinceLastCrossing = now - lastCenterCrossing;
    const avgVelocity = velocityHistory.slice(-5).reduce((sum, v) => sum + v.velocity, 0) / Math.min(5, velocityHistory.length);
    
    // Get recent motion intensity from accelerometer
    const recentMotion = motionHistory.slice(-10);
    const avgMotionIntensity = recentMotion.length > 0 
        ? recentMotion.reduce((sum, m) => sum + m.acceleration, 0) / recentMotion.length 
        : 0;
    
    // Conditions for a valid swing:
    // 1. We were at/approaching center and now we're leaving
    // 2. Enough time has passed since last crossing
    // 3. We've moved far enough away from center during this swing
    // 4. We have sufficient velocity (not just drifting)
    // 5. Accelerometer confirms we're in motion
    const wasNearCenter = prevPhase === 'at_center' || prevPhase === 'approaching_center';
    const nowLeavingCenter = movementPhase === 'leaving_center';
    const enoughTimePassed = timeSinceLastCrossing > MIN_SWING_INTERVAL;
    const movedFarEnough = maxDistanceThisSwing >= SWING_THRESHOLD;
    const sufficientVelocity = avgVelocity > MIN_VELOCITY;
    const motionDetected = avgMotionIntensity > (baselineAcceleration + noiseThreshold);
    
    console.log('📊 State:', {
        phase: movementPhase,
        dist: distanceFromCenter.toFixed(2),
        vel: avgVelocity.toFixed(2),
        maxDist: maxDistanceThisSwing.toFixed(2),
        motion: avgMotionIntensity.toFixed(2),
        timeSince: timeSinceLastCrossing
    });
    
    if (wasNearCenter && nowLeavingCenter && enoughTimePassed && movedFarEnough && sufficientVelocity) {
        // Additional validation: check if this is a real swing arc
        // Look at position history to confirm we went out and came back
        const recentPositions = positionHistory.slice(-10);
        const hadDistanceVariation = recentPositions.some(p => p.distanceFromCenter > SWING_THRESHOLD);
        
        if (hadDistanceVariation || swingCount === 0) { // Always count first swing
            swingCount++;
            lastCenterCrossing = now;
            
            // Update max height based on how far they swung
            const swingIntensity = Math.round(maxDistanceThisSwing * 10);
            if (swingIntensity > maxAcceleration) {
                maxAcceleration = swingIntensity;
                document.getElementById('maxHeight').textContent = maxAcceleration;
            }
            
            document.getElementById('swingCount').textContent = swingCount;
            
            console.log('✨ SWING DETECTED!', {
                count: swingCount,
                maxDistance: maxDistanceThisSwing.toFixed(2) + 'm',
                avgVelocity: avgVelocity.toFixed(2) + 'm/s',
                intensity: swingIntensity,
                motion: avgMotionIntensity.toFixed(2)
            });
            
            // Reset for next swing
            maxDistanceThisSwing = 0;
            
            // Vibration feedback
            if (navigator.vibrate) {
                navigator.vibrate(50);
            }
        }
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
    if (!isTracking) return;
    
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
    
    // Calculate baseline acceleration during calibration or when still
    if (isCalibrating && motionHistory.length > 10) {
        const recent = motionHistory.slice(-10);
        baselineAcceleration = recent.reduce((sum, m) => sum + m.acceleration, 0) / recent.length;
    }
    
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
// Swing tracking state - REBUILT WITH CALIBRATION AND SENSOR FUSION
let isTracking = false;
let isCalibrating = false;
let startTime = null;
let swingCount = 0;
let maxIntensity = 0;
let maxHeight = 0;
let sessionData = {};

// --- SENSOR AND CALIBRATION DATA ---
let calibrationData = {
    gravity: { x: 0, y: 0, z: 0 }, // Average gravity vector
    baselinePosition: null, // Calibrated GPS position
    isComplete: false
};
let calibrationReadings = {
    accel: [],
    gps: []
};
const CALIBRATION_DURATION = 5000; // 5 seconds

// GPS and position tracking
let gpsWatchId = null;
let positionHistory = [];
let validPositions = []; // GPS positions after outlier filtering
const MAX_POSITION_HISTORY = 20;
const GPS_OUTLIER_THRESHOLD = 25; // meters - positions beyond this are likely errors
const GPS_ACCURACY_THRESHOLD = 20; // meters - ignore low accuracy readings

// Enhanced accelerometer/gyro tracking
let lastMotionTime = Date.now();
let lastWorldAcceleration = { x: 0, y: 0, z: 0 };
let worldVelocity = { x: 0, y: 0, z: 0 };
let worldPosition = { x: 0, y: 0, z: 0 };
let lastSwingTime = 0;

// State for detecting pass-through-center
let wasOnPositiveSide = null; // Was the swing on the positive side of the calibrated center?

// Tuned parameters for new algorithm
const SWING_PASS_THROUGH_THRESHOLD = 0.5; // m/s - Velocity needed to count as a swing pass-through
const MIN_SWING_INTERVAL = 300; // ms - to prevent double counting
const VELOCITY_DECAY = 0.95; // Decay velocity over time

// Screen management
const screens = {
    start: document.getElementById('startScreen'),
    calibration: document.getElementById('calibrationScreen'),
    tracking: document.getElementById('trackingScreen'),
    results: document.getElementById('resultsScreen')
};

function showScreen(screenName) {
    Object.values(screens).forEach(screen => screen.classList.remove('active'));
    screens[screenName].classList.add('active');
}

// Start button initiates calibration
document.getElementById('startBtn').addEventListener('click', async () => {
    // Request motion and orientation permissions
    let motionPermission = 'granted';
    if (typeof DeviceMotionEvent.requestPermission === 'function') {
        motionPermission = await DeviceMotionEvent.requestPermission();
    }
    
    let orientationPermission = 'granted';
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        orientationPermission = await DeviceOrientationEvent.requestPermission();
    }

    if (motionPermission !== 'granted' || orientationPermission !== 'granted') {
        alert('Motion and Orientation permissions are required to track your swings!');
        return;
    }
    
    startCalibration();
});

function startCalibration() {
    isCalibrating = true;
    calibrationData.isComplete = false;
    calibrationReadings = { accel: [], gps: [] };
    
    showScreen('calibration');
    document.getElementById('progressBar').style.width = '0%';
    document.getElementById('calibrationStatus').textContent = 'Getting a stable reading...';

    window.addEventListener('devicemotion', handleCalibrationMotion);
    
    if (navigator.geolocation) {
        // Use high-frequency polling for calibration
        gpsWatchId = navigator.geolocation.watchPosition(
            handleCalibrationGPS,
            handleGPSError,
            { enableHighAccuracy: true, maximumAge: 0, timeout: 5000 }
        );
    }

    const calibrationStartTime = Date.now();
    const intervalId = setInterval(() => {
        const elapsed = Date.now() - calibrationStartTime;
        const progress = Math.min(100, (elapsed / CALIBRATION_DURATION) * 100);
        document.getElementById('progressBar').style.width = `${progress}%`;

        if (elapsed >= CALIBRATION_DURATION) {
            clearInterval(intervalId);
            finishCalibration();
        }
    }, 100);
}

function handleCalibrationMotion(event) {
    if (!isCalibrating || !event.accelerationIncludingGravity) return;
    const { x, y, z } = event.accelerationIncludingGravity;
    calibrationReadings.accel.push({ x, y, z });
}

function handleCalibrationGPS(position) {
    if (!isCalibrating) return;
    if (position.coords.accuracy < GPS_ACCURACY_THRESHOLD) {
        calibrationReadings.gps.push({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude
        });
    }
}

function finishCalibration() {
    isCalibrating = false;
    window.removeEventListener('devicemotion', handleCalibrationMotion);

    // Stop high-frequency GPS polling
    if (gpsWatchId) navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;

    // --- Process Accelerometer Data ---
    if (calibrationReadings.accel.length < 10) {
        alert("Could not get a stable motion reading. Please try again.");
        showScreen('start');
        return;
    }
    // Average the readings to find the gravity vector
    let avgAccel = { x: 0, y: 0, z: 0 };
    for (const reading of calibrationReadings.accel) {
        avgAccel.x += reading.x;
        avgAccel.y += reading.y;
        avgAccel.z += reading.z;
    }
    avgAccel.x /= calibrationReadings.accel.length;
    avgAccel.y /= calibrationReadings.accel.length;
    avgAccel.z /= calibrationReadings.accel.length;

    // Normalize to get a unit vector for gravity direction
    const mag = Math.sqrt(avgAccel.x**2 + avgAccel.y**2 + avgAccel.z**2);
    calibrationData.gravity = {
        x: avgAccel.x / mag,
        y: avgAccel.y / mag,
        z: avgAccel.z / mag
    };
    console.log('Calibrated Gravity Vector:', calibrationData.gravity);

    // --- Process GPS Data ---
    if (calibrationReadings.gps.length > 0) {
        let avgLat = 0, avgLon = 0;
        for (const pos of calibrationReadings.gps) {
            avgLat += pos.latitude;
            avgLon += pos.longitude;
        }
        calibrationData.baselinePosition = {
            latitude: avgLat / calibrationReadings.gps.length,
            longitude: avgLon / calibrationReadings.gps.length,
        };
        console.log('📍 Calibrated Baseline GPS:', calibrationData.baselinePosition);
    } else {
        console.warn('Could not get a stable GPS lock during calibration. GPS features will be limited.');
    }
    
    calibrationData.isComplete = true;
    document.getElementById('calibrationStatus').textContent = 'Calibration Complete!';

    setTimeout(startTracking, 500); // Give user a moment to see completion
}

function startTracking() {
    if (!calibrationData.isComplete) {
        alert("Calibration failed. Please try again.");
        showScreen('start');
        return;
    }
    
    // Reset state
    isTracking = true;
    startTime = Date.now();
    swingCount = 0;
    maxIntensity = 0;
    maxHeight = 0;
    positionHistory = [];
    validPositions = [];
    if (calibrationData.baselinePosition) {
        validPositions.push({ ...calibrationData.baselinePosition, timestamp: Date.now(), accuracy: 5 });
    }
    lastSwingTime = 0;
    wasOnPositiveSide = null;
    worldVelocity = { x: 0, y: 0, z: 0 };
    worldPosition = { x: 0, y: 0, z: 0 };
    
    showScreen('tracking');
    
    document.getElementById('swingCount').textContent = '0';
    updateHeightDisplay(0);
    updateLiveStats();
    
    // Start listeners
    window.addEventListener('devicemotion', handleMotion);
    // Note: Gyroscope (DeviceOrientation) isn't explicitly used here, as the gravity vector calibration
    // provides a more stable world-frame reference. The core logic now relies on projecting
    // acceleration onto the plane perpendicular to gravity.
    
    if (navigator.geolocation) {
        gpsWatchId = navigator.geolocation.watchPosition(
            handleGPSUpdate,
            handleGPSError,
            { enableHighAccuracy: true, maximumAge: 1000, timeout: 5000 }
        );
    }
    
    updateTimer();
}

function handleGPSUpdate(position) {
    if (!isTracking || !calibrationData.baselinePosition) return;
    
    const { latitude, longitude, accuracy } = position.coords;
    if (accuracy > GPS_ACCURACY_THRESHOLD) return;
    
    const distance = calculateDistance(
        calibrationData.baselinePosition.latitude,
        calibrationData.baselinePosition.longitude,
        latitude,
        longitude
    );
    
    // Filter outliers based on calibrated center
    if (distance > GPS_OUTLIER_THRESHOLD) {
        console.log('🚫 GPS outlier filtered:', distance.toFixed(2), 'm from baseline');
        return;
    }
    
    const newPosition = { latitude, longitude, accuracy, timestamp: Date.now() };
    positionHistory.push(newPosition);
    validPositions.push(newPosition);
    if (positionHistory.length > MAX_POSITION_HISTORY) positionHistory.shift();
}

function handleMotion(event) {
    if (!isTracking || !event.acceleration || !calibrationData.isComplete) return;

    const acc = event.acceleration; // Linear acceleration (without gravity)
    const currentTime = Date.now();
    const dt = Math.min((currentTime - lastMotionTime) / 1000, 0.1);
    lastMotionTime = currentTime;

    // --- World-Frame Transformation ---
    // Project the acceleration onto the plane perpendicular to gravity.
    // This gives us the horizontal component of motion, regardless of phone orientation.
    const g = calibrationData.gravity;
    const dotProduct = acc.x * g.x + acc.y * g.y + acc.z * g.z;
    
    const worldAccel = {
        x: acc.x - dotProduct * g.x,
        y: acc.y - dotProduct * g.y,
        z: acc.z - dotProduct * g.z
    };

    // Integrate to get velocity
    worldVelocity.x += worldAccel.x * dt;
    worldVelocity.y += worldAccel.y * dt;
    worldVelocity.z += worldAccel.z * dt;

    // Integrate to get position (relative to calibrated center)
    worldPosition.x += worldVelocity.x * dt;
    worldPosition.y += worldVelocity.y * dt;
    worldPosition.z += worldVelocity.z * dt;

    // Apply decay/drag to velocity and position to prevent drift
    worldVelocity.x *= VELOCITY_DECAY;
    worldVelocity.y *= VELOCITY_DECAY;
    worldVelocity.z *= VELOCITY_DECAY;
    // Position should naturally return to zero as velocity decays
    worldPosition.x *= VELOCITY_DECAY;
    worldPosition.y *= VELOCITY_DECAY;
    worldPosition.z *= VELOCITY_DECAY;

    // --- Swing Detection: Passing through the center ---
    // Heuristic: Pick the dominant axis of motion for this swing.
    const posMagnitude = {x: Math.abs(worldPosition.x), y: Math.abs(worldPosition.y), z: Math.abs(worldPosition.z)};
    let dominantAxis = 'x';
    if(posMagnitude.y > posMagnitude.x && posMagnitude.y > posMagnitude.z) dominantAxis = 'y';
    if(posMagnitude.z > posMagnitude.x && posMagnitude.z > posMagnitude.y) dominantAxis = 'z';

    const positionOnAxis = worldPosition[dominantAxis];
    const velocityOnAxis = worldVelocity[dominantAxis];
    const currentSideIsPositive = positionOnAxis > 0;
    
    // Initialize which side we started on
    if (wasOnPositiveSide === null && Math.abs(positionOnAxis) > 0.1) {
        wasOnPositiveSide = currentSideIsPositive;
    }

    // Check for a crossing event
    if (wasOnPositiveSide !== null && currentSideIsPositive !== wasOnPositiveSide) {
        const speed = Math.sqrt(worldVelocity.x**2 + worldVelocity.y**2 + worldVelocity.z**2);
        
        if (speed > SWING_PASS_THROUGH_THRESHOLD && (currentTime - lastSwingTime) > MIN_SWING_INTERVAL) {
            swingCount++;
            lastSwingTime = currentTime;
            wasOnPositiveSide = currentSideIsPositive; // Update the side we are now on

            const intensity = speed;
            if (intensity > maxIntensity) {
                maxIntensity = intensity;
                // Simple physics approximation: h = v^2 / (2g)
                maxHeight = (intensity * intensity) / (2 * 9.8);
                updateHeightDisplay(maxHeight);
            }
            
            // UI Feedback
            const swingCountEl = document.getElementById('swingCount');
            swingCountEl.textContent = swingCount;
            swingCountEl.closest('.stat-card-live')?.classList.add('pulse');
            setTimeout(() => swingCountEl.closest('.stat-card-live')?.classList.remove('pulse'), 300);

            console.log(`🎯 SWING #${swingCount} DETECTED! Speed: ${speed.toFixed(2)} m/s`);
            
            const ding = new Audio('ding.mp3');
            ding.play().catch(err => console.log('Audio play failed:', err));
            if (navigator.vibrate) navigator.vibrate(50);
        }
    }
    
    updateLiveStats();
}


function handleGPSError(error) {
    console.warn('GPS error:', error.message);
}

function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371e3; // meters
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;
    
    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    
    return R * c;
}

function updateHeightDisplay(heightInMeters) {
    const locale = navigator.language || 'en-US';
    const isUS = locale.startsWith('en-US');
    
    if (isUS) {
        const feet = heightInMeters * 3.28084;
        document.getElementById('maxHeight').textContent = `${feet.toFixed(1)} ft`;
    } else {
        document.getElementById('maxHeight').textContent = `${heightInMeters.toFixed(1)} m`;
    }
}

function updateLiveStats() {
    if (!isTracking) return;
    
    const locale = navigator.language || 'en-US';
    const isUS = locale.startsWith('en-US');
    
    const speedMps = Math.sqrt(worldVelocity.x**2 + worldVelocity.y**2 + worldVelocity.z**2);
    let speedDisplay = '0';
    
    if (isUS) {
        const mph = speedMps * 2.23694;
        speedDisplay = mph > 0.1 ? mph.toFixed(1) : '0';
    } else {
        const kph = speedMps * 3.6;
        speedDisplay = kph > 0.1 ? kph.toFixed(1) : '0';
    }
    
    const speedUnit = isUS ? ' mph' : ' kph';
    document.getElementById('currentSpeed').textContent = speedDisplay + (speedDisplay === '0' ? '' : speedUnit);
    
    document.getElementById('avgSpeedLive').textContent = 'N/A'; // Avg speed is now a post-session metric
    
    document.getElementById('peakIntensity').textContent = Math.round(maxIntensity * 10);
    
    const elapsedMinutes = (Date.now() - startTime) / 60000;
    const swingRate = elapsedMinutes > 0 ? Math.round(swingCount / elapsedMinutes) : 0;
    document.getElementById('swingRate').textContent = `${swingRate}/min`;
}

function updateTimer() {
    if (!isTracking && !isCalibrating) return;
    
    if (isTracking) {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        const minutes = Math.floor(elapsed / 60);
        const seconds = elapsed % 60;
        document.querySelector('.tracking-time').textContent = 
            `${minutes}:${seconds.toString().padStart(2, '0')}`;
    }
    
    requestAnimationFrame(updateTimer);
}

document.getElementById('stopBtn').addEventListener('click', stopTracking);

function stopTracking() {
    if (!isTracking) return;
    isTracking = false;
    window.removeEventListener('devicemotion', handleMotion);
    
    if (gpsWatchId !== null) {
        navigator.geolocation.clearWatch(gpsWatchId);
        gpsWatchId = null;
    }
    
    const duration = Math.floor((Date.now() - startTime) / 1000);
    
    // For now, avg speed calc is simplified. A real implementation
    // would store all velocity magnitudes and average them.
    const avgSpeedVal = maxIntensity / 2; // A rough estimate
    const locale = navigator.language || 'en-US';
    const isUS = locale.startsWith('en-US');
    let avgSpeed;
    if (isUS) {
        avgSpeed = (avgSpeedVal * 2.23694).toFixed(1) + ' mph';
    } else {
        avgSpeed = (avgSpeedVal * 3.6).toFixed(1) + ' kph';
    }
    
    sessionData = {
        duration,
        totalSwings: swingCount,
        avgSpeed: avgSpeed,
        maxIntensity: Math.round(maxIntensity * 10),
        gpsDataPoints: validPositions.length,
    };
    
    console.log('📊 Session Summary:', sessionData);
    
    showResults();
}

async function showResults() {
    showScreen('results');
    
    const minutes = Math.floor(sessionData.duration / 60);
    const seconds = sessionData.duration % 60;
    document.getElementById('totalTime').textContent = 
        `${minutes}:${seconds.toString().padStart(2, '0')}`;
    document.getElementById('totalSwings').textContent = sessionData.totalSwings;
    document.getElementById('avgSpeed').textContent = sessionData.avgSpeed;
    document.getElementById('maxIntensity').textContent = sessionData.maxIntensity;
    
    await generateAchievement();
}

async function generateAchievement() {
    const { totalSwings, maxIntensity, duration } = sessionData;
    
    let achievementType, description, prompt;
    
    if (totalSwings > 50) {
        achievementType = "Swing Master";
        description = `You completed ${totalSwings} swings! Your dedication is unmatched.`;
        prompt = "abstract flowing waves of energy, vibrant colors, dynamic motion, ethereal and fluid";
    } else if (maxIntensity > 8) { // Adjusted for new intensity metric (m/s)
        achievementType = "Power Swinger";
        description = `You reached a peak power of ${maxIntensity}! Truly impressive force.`;
        prompt = "a supernova of energy, explosive light, powerful particle trails, cosmic power, abstract";
    } else if (duration > 180) {
        achievementType = "Zen Swinger";
        description = `You swung for ${Math.floor(duration / 60)} minutes. Pure meditation in motion.`;
        prompt = "peaceful zen garden, flowing water, serene atmosphere, calm and tranquil, balanced composition";
    } else {
        achievementType = "Free Spirit";
        description = "Every swing is a moment of joy. You embraced the freedom of the motion!";
        prompt = "playful abstract shapes, joyful colors, sense of movement and happiness, light and airy";
    }
    
    document.getElementById('achievementDesc').textContent = description;
    
    const container = document.getElementById('imageContainer');
    container.innerHTML = `<div class="loading-spinner"></div><p class="loading-text">Generating your unique swing art...</p>`;
    container.classList.add('loading');

    try {
        const result = await websim.imageGen({
            prompt: prompt,
            aspect_ratio: "1:1"
        });
        
        container.classList.remove('loading');
        container.innerHTML = `<img src="${result.url}" alt="${achievementType}">`;
    } catch (error) {
        console.error('Image generation failed:', error);
        container.innerHTML = 
            '<p>Achievement unlocked! ✨</p>';
    }
}

document.getElementById('restartBtn').addEventListener('click', () => {
    showScreen('start');
});
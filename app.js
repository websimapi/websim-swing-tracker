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
    maxAcceleration = 0;
    accelerationHistory = [];
    motionHistory = [];
    isCalibrated = false;
    calibrationSamples = [];
    baselineAcceleration = 0;
    lastPeakTime = Date.now();
    lastSwingDirection = 0;
    noiseThreshold = 2.5;
    
    showScreen('tracking');
    
    // Start motion listener
    window.addEventListener('devicemotion', handleMotion);
    
    // Update timer
    updateTimer();
}

function handleMotion(event) {
    if (!isTracking) return;
    
    const acc = event.accelerationIncludingGravity;
    const rotation = event.rotationRate;
    
    if (!acc) return;
    
    const x = acc.x || 0;
    const y = acc.y || 0;
    const z = acc.z || 0;
    
    // Get rotation data (gyroscope)
    const alpha = rotation ? (rotation.alpha || 0) : 0;
    const beta = rotation ? (rotation.beta || 0) : 0;
    const gamma = rotation ? (rotation.gamma || 0) : 0;
    
    // Calculate total acceleration magnitude
    const totalAcceleration = Math.sqrt(x * x + y * y + z * z);
    
    // Calculate rotation magnitude (angular velocity)
    const rotationMagnitude = Math.sqrt(alpha * alpha + beta * beta + gamma * gamma);
    
    // Primary swing axis - typically the beta (pitch) axis for forward/backward swing
    const primaryAxis = beta;
    
    // Calibration phase - collect baseline samples when phone is still/in pocket
    if (!isCalibrated) {
        calibrationSamples.push({
            acceleration: totalAcceleration,
            rotation: rotationMagnitude
        });
        if (calibrationSamples.length >= 50) { // More samples for better baseline
            baselineAcceleration = calibrationSamples.reduce((sum, s) => sum + s.acceleration, 0) / calibrationSamples.length;
            const baselineRotation = calibrationSamples.reduce((sum, s) => sum + s.rotation, 0) / calibrationSamples.length;
            
            // Set noise threshold based on baseline variance
            const variance = calibrationSamples.reduce((sum, s) => sum + Math.pow(s.acceleration - baselineAcceleration, 2), 0) / calibrationSamples.length;
            noiseThreshold = Math.max(2.5, Math.sqrt(variance) * 3);
            
            isCalibrated = true;
            console.log('Calibrated - Baseline:', baselineAcceleration, 'Noise threshold:', noiseThreshold);
        }
        return;
    }
    
    // Calculate deviation from baseline (removes gravity/static noise)
    const accelerationDeviation = Math.abs(totalAcceleration - baselineAcceleration);
    
    // Combined swing intensity
    const swingIntensity = accelerationDeviation + (rotationMagnitude * 1.5);
    
    // Record motion history for analysis
    const now = Date.now();
    motionHistory.push({
        timestamp: now,
        intensity: swingIntensity,
        acceleration: totalAcceleration,
        rotation: rotationMagnitude,
        primaryAxis: primaryAxis,
        x, y, z,
        alpha, beta, gamma
    });
    
    // Keep only last 3 seconds of data
    motionHistory = motionHistory.filter(m => now - m.timestamp < 3000);
    
    // Apply moving average filter to smooth out noise
    const recentMotion = motionHistory.slice(-10);
    const smoothedIntensity = recentMotion.reduce((sum, m) => sum + m.intensity, 0) / recentMotion.length;
    const smoothedRotation = recentMotion.reduce((sum, m) => sum + m.rotation, 0) / recentMotion.length;
    const smoothedPrimaryAxis = recentMotion.reduce((sum, m) => sum + m.primaryAxis, 0) / recentMotion.length;
    
    accelerationHistory.push(smoothedIntensity);
    if (accelerationHistory.length > 30) accelerationHistory.shift();
    
    // Detect swing direction based on primary axis (beta - forward/backward tilt)
    let currentDirection = 0;
    if (smoothedPrimaryAxis > 10) currentDirection = 1; // Forward swing
    else if (smoothedPrimaryAxis < -10) currentDirection = -1; // Backward swing
    
    // Detect direction reversal (the key to detecting a real swing!)
    const directionChanged = currentDirection !== 0 && 
                            lastSwingDirection !== 0 && 
                            currentDirection !== lastSwingDirection;
    
    // Calculate intensity trend (increasing or decreasing)
    const recentIntensities = motionHistory.slice(-15).map(m => m.intensity);
    const isIntensityIncreasing = recentIntensities.length >= 10 && 
                                  recentIntensities.slice(-5).reduce((a,b) => a+b, 0) > 
                                  recentIntensities.slice(0, 5).reduce((a,b) => a+b, 0);
    
    const timeSinceLastSwing = now - lastPeakTime;
    
    // A VALID SWING requires ALL of these conditions:
    // 1. Direction change detected (pendulum motion)
    // 2. High rotation velocity (>4 rad/s indicates real swinging motion)
    // 3. High smoothed intensity (>8 after filtering, well above noise)
    // 4. At least 700ms since last swing (realistic swing period)
    // 5. Intensity must be increasing at the peak (rules out trailing motion)
    const isValidSwing = directionChanged &&
                        smoothedRotation > 4.0 &&
                        smoothedIntensity > 8 &&
                        timeSinceLastSwing > 700 &&
                        isIntensityIncreasing;
    
    if (isValidSwing) {
        swingCount++;
        lastPeakTime = now;
        lastSwingDirection = currentDirection;
        document.getElementById('swingCount').textContent = swingCount;
        
        console.log('SWING DETECTED!', {
            direction: currentDirection,
            rotation: smoothedRotation.toFixed(2),
            intensity: smoothedIntensity.toFixed(2),
            timeSince: timeSinceLastSwing
        });
        
        // Trigger vibration feedback
        if (navigator.vibrate) {
            navigator.vibrate(50);
        }
    }
    
    // Update direction tracking
    if (currentDirection !== 0) {
        lastSwingDirection = currentDirection;
    }
    
    // Track max intensity (only when moving significantly)
    if (smoothedIntensity > noiseThreshold) {
        const displayIntensity = Math.round(smoothedIntensity);
        if (displayIntensity > maxAcceleration) {
            maxAcceleration = displayIntensity;
            document.getElementById('maxHeight').textContent = maxAcceleration;
        }
    }
    
    lastAcceleration = smoothedIntensity;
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
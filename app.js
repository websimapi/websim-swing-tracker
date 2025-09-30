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
    isCalibrated = false;
    calibrationSamples = [];
    baselineAcceleration = 0;
    lastPeakTime = Date.now(); // Set initial time to prevent immediate counting
    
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
    
    // Calibration phase - collect baseline samples when phone is still/in pocket
    if (!isCalibrated) {
        calibrationSamples.push(totalAcceleration);
        if (calibrationSamples.length >= 30) {
            baselineAcceleration = calibrationSamples.reduce((a, b) => a + b, 0) / calibrationSamples.length;
            isCalibrated = true;
            console.log('Calibrated baseline:', baselineAcceleration);
        }
        return;
    }
    
    // Calculate deviation from baseline (removes gravity/static noise)
    const accelerationDeviation = Math.abs(totalAcceleration - baselineAcceleration);
    
    // Combined swing intensity (acceleration deviation + rotation)
    const swingIntensity = accelerationDeviation + (rotationMagnitude * 2);
    
    accelerationHistory.push(swingIntensity);
    if (accelerationHistory.length > 20) accelerationHistory.shift();
    
    // Detect swing peaks using derivative and threshold
    const accelerationChange = swingIntensity - lastAcceleration;
    peakDetectionWindow.push({ 
        intensity: swingIntensity, 
        change: accelerationChange, 
        rotation: rotationMagnitude,
        timestamp: Date.now()
    });
    if (peakDetectionWindow.length > 7) peakDetectionWindow.shift();
    
    const now = Date.now();
    
    // Detect swing direction change (peak detection)
    if (peakDetectionWindow.length >= 7) {
        const recent = peakDetectionWindow.slice(-5);
        const avgIntensity = recent.reduce((sum, d) => sum + d.intensity, 0) / recent.length;
        const avgRotation = recent.reduce((sum, d) => sum + d.rotation, 0) / recent.length;
        
        // Find if there's a clear peak in the middle of our window
        const middle = recent[2];
        const isPeak = middle.intensity > recent[0].intensity && 
                       middle.intensity > recent[1].intensity &&
                       middle.intensity > recent[3].intensity &&
                       middle.intensity > recent[4].intensity;
        
        // A swing is detected when:
        // 1. Clear peak detected in the middle of window
        // 2. Significant rotation is present (>2.5 rad/s)
        // 3. High enough intensity deviation from baseline (>5)
        // 4. At least 800ms has passed since last swing (realistic swing period)
        const timeSinceLastSwing = now - lastPeakTime;
        
        if (isPeak && 
            avgRotation > 2.5 && 
            middle.intensity > 5 && 
            timeSinceLastSwing > 800) {
            
            swingCount++;
            lastPeakTime = now;
            isInSwing = true;
            document.getElementById('swingCount').textContent = swingCount;
            
            // Trigger a small vibration feedback if available
            if (navigator.vibrate) {
                navigator.vibrate(50);
            }
        }
        
        // Reset swing state when intensity drops
        if (avgIntensity < 3 && timeSinceLastSwing > 1000) {
            isInSwing = false;
        }
    }
    
    // Track max intensity (height indicator) - only after calibration
    const displayIntensity = swingIntensity;
    if (displayIntensity > maxAcceleration) {
        maxAcceleration = displayIntensity;
        document.getElementById('maxHeight').textContent = Math.round(maxAcceleration);
    }
    
    lastAcceleration = swingIntensity;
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
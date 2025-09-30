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
let directionChangeFrames = 0;
let currentDirection = 0;
const DIRECTION_CHANGE_THRESHOLD = 8; // frames needed to confirm direction change
const SWING_COOLDOWN = 1000; // minimum ms between swing counts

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
    
    // Combined swing intensity (acceleration + rotation)
    const swingIntensity = totalAcceleration + (rotationMagnitude * 2);
    
    accelerationHistory.push(swingIntensity);
    if (accelerationHistory.length > 20) accelerationHistory.shift();
    
    // Calculate acceleration change (derivative)
    const accelerationChange = swingIntensity - lastAcceleration;
    
    // Detect direction based on acceleration change
    let newDirection = 0;
    if (accelerationChange > 1.5) {
        newDirection = 1; // accelerating forward
    } else if (accelerationChange < -1.5) {
        newDirection = -1; // accelerating backward
    }
    
    // Track consistent direction changes
    if (newDirection !== 0 && newDirection !== currentDirection) {
        directionChangeFrames++;
    } else if (newDirection === currentDirection) {
        directionChangeFrames = 0;
    }
    
    const now = Date.now();
    
    // Only count a swing when direction has consistently changed
    if (directionChangeFrames >= DIRECTION_CHANGE_THRESHOLD && 
        now - lastPeakTime > SWING_COOLDOWN &&
        swingIntensity > 12) {
        
        swingCount++;
        lastPeakTime = now;
        currentDirection = newDirection;
        directionChangeFrames = 0;
        
        document.getElementById('swingCount').textContent = swingCount;
        
        // Trigger a small vibration feedback if available
        if (navigator.vibrate) {
            navigator.vibrate(50);
        }
    }
    
    // Track max intensity and convert to estimated height in feet
    if (swingIntensity > maxAcceleration) {
        maxAcceleration = swingIntensity;
        // Convert acceleration magnitude to estimated swing height in feet
        // Calibrated: intensity of ~15-20 = ~6-8 feet, 25-30 = ~10-12 feet
        const heightInFeet = Math.max(0, (maxAcceleration - 10) * 0.5);
        document.getElementById('maxHeight').textContent = heightInFeet.toFixed(1) + " ft";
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
    
    // Convert max intensity to feet for display
    const heightInFeet = Math.max(0, (sessionData.maxIntensity - 10) * 0.5);
    document.getElementById('maxIntensity').textContent = heightInFeet.toFixed(1) + " ft";
    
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
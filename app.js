// Swing tracking state - SIMPLIFIED
let isTracking = false;
let startTime = null;
let swingCount = 0;
let maxIntensity = 0;
let maxHeight = 0; // Actual height in meters
let sessionData = {}; // Store session results

// Simple accelerometer-based detection
let lastAccelerationDirection = 0; // -1, 0, or 1
let currentAcceleration = 0;
let smoothedAcceleration = 0;
let accelerationHistory = [];
let currentVelocity = 0; // Track velocity in m/s
let velocityHistory = [];
let lastMotionTime = Date.now();
const SMOOTHING_FACTOR = 0.3;
const DIRECTION_CHANGE_THRESHOLD = 2.0; // m/s² - increased from 1.5 to require stronger movement
const NOISE_FILTER = 0.5; // Ignore tiny movements
const VELOCITY_THRESHOLD = 0.2; // Below this, velocity is considered 0
let lastSwingTime = 0;
const MIN_SWING_INTERVAL = 600; // ms - increased from 300 to 600 to prevent double-counting
let peakAcceleration = 0; // Track peak of current swing arc
let valleyAcceleration = 0; // Track valley of current swing arc
const PEAK_THRESHOLD = 3.0; // Must reach this intensity before direction change counts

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
    lastSwingTime = 0;
    
    showScreen('tracking');
    
    document.getElementById('swingCount').textContent = '0';
    updateHeightDisplay(0);
    updateLiveStats();
    
    // Start motion listener
    window.addEventListener('devicemotion', handleMotion);
    
    // Update timer
    updateTimer();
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

function handleMotion(event) {
    if (!isTracking) return;
    
    const acc = event.accelerationIncludingGravity;
    if (!acc) return;
    
    // Calculate time delta
    const now = Date.now();
    const dt = Math.min((now - lastMotionTime) / 1000, 0.1); // Cap dt to prevent huge jumps
    lastMotionTime = now;
    
    // Use Y-axis as primary swing direction (forward/backward on swing)
    // Most phones in pocket will have Y-axis aligned with swing motion
    const y = acc.y || 0;
    
    // Smooth the acceleration to reduce noise
    smoothedAcceleration = SMOOTHING_FACTOR * y + (1 - SMOOTHING_FACTOR) * smoothedAcceleration;
    
    // Filter out noise
    if (Math.abs(smoothedAcceleration) < NOISE_FILTER) {
        currentAcceleration = 0;
    } else {
        currentAcceleration = smoothedAcceleration;
    }
    
    // Calculate velocity: v = v0 + a*dt
    // Only integrate acceleration if it's significant
    if (Math.abs(currentAcceleration) > NOISE_FILTER) {
        currentVelocity = currentVelocity + (currentAcceleration * dt);
    }
    
    // Apply stronger decay to velocity to simulate friction/air resistance
    const VELOCITY_DECAY = 0.92;
    currentVelocity = currentVelocity * VELOCITY_DECAY;
    
    // If velocity is very small, snap to 0
    if (Math.abs(currentVelocity) < VELOCITY_THRESHOLD) {
        currentVelocity = 0;
    }
    
    // Only store non-zero velocities for averaging (to get meaningful average speed)
    if (Math.abs(currentVelocity) > VELOCITY_THRESHOLD) {
        velocityHistory.push(Math.abs(currentVelocity));
        if (velocityHistory.length > 50) velocityHistory.shift();
    }
    
    // Track peaks and valleys in the acceleration arc
    if (currentAcceleration > peakAcceleration) {
        peakAcceleration = currentAcceleration;
    }
    if (currentAcceleration < valleyAcceleration) {
        valleyAcceleration = currentAcceleration;
    }
    
    // Determine current direction: -1 (negative), 0 (neutral), or 1 (positive)
    let currentDirection = 0;
    if (currentAcceleration > DIRECTION_CHANGE_THRESHOLD) {
        currentDirection = 1;
    } else if (currentAcceleration < -DIRECTION_CHANGE_THRESHOLD) {
        currentDirection = -1;
    }
    
    // Calculate the arc magnitude (how far did we swing?)
    const arcMagnitude = Math.abs(peakAcceleration - valleyAcceleration);
    
    // Only count if:
    // 1. Direction changed
    // 2. Enough time has passed
    // 3. The arc was significant enough (not just wobbling)
    if (currentDirection !== 0 && 
        lastAccelerationDirection !== 0 && 
        currentDirection !== lastAccelerationDirection &&
        now - lastSwingTime > MIN_SWING_INTERVAL &&
        arcMagnitude > PEAK_THRESHOLD) {
        
        // Direction changed! Count a swing
        swingCount++;
        lastSwingTime = now;
        
        // Reset peak/valley tracking for next swing
        peakAcceleration = currentAcceleration;
        valleyAcceleration = currentAcceleration;
        
        // Update swing count with pulse effect
        const swingCountEl = document.getElementById('swingCount');
        swingCountEl.textContent = swingCount;
        swingCountEl.closest('.stat-card-live')?.classList.add('pulse');
        setTimeout(() => {
            swingCountEl.closest('.stat-card-live')?.classList.remove('pulse');
        }, 300);
        
        console.log('🎯 SWING!', {
            count: swingCount,
            direction: currentDirection > 0 ? 'forward' : 'backward',
            acceleration: currentAcceleration.toFixed(2),
            arcMagnitude: arcMagnitude.toFixed(2)
        });
        
        // Track intensity and estimate height
        // Rough estimation: intensity relates to swing arc, convert to approximate height
        // Using physics approximation: higher acceleration = higher swing
        const intensity = Math.abs(currentAcceleration);
        if (intensity > maxIntensity) {
            maxIntensity = intensity;
            // Estimate height: acceleration to height conversion (rough approximation)
            // Using v² = 2gh rearranged, where acceleration gives us velocity estimate
            maxHeight = (intensity * intensity) / (2 * 9.8); // h = a²/(2g)
            updateHeightDisplay(maxHeight);
        }
        
        // Play ding sound
        const ding = new Audio('ding.mp3');
        ding.play().catch(err => console.log('Audio play failed:', err));
        
        // Vibration feedback
        if (navigator.vibrate) {
            navigator.vibrate(50);
        }
    }
    
    // Update direction tracking
    if (currentDirection !== 0) {
        lastAccelerationDirection = currentDirection;
    }
    
    // Store for stats
    accelerationHistory.push(Math.abs(currentAcceleration));
    if (accelerationHistory.length > 100) accelerationHistory.shift();
    
    // Update live stats periodically
    updateLiveStats();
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
    
    // Calculate session stats
    const duration = Math.floor((Date.now() - startTime) / 1000);
    
    // Calculate average from stored velocities (already filtered for non-zero)
    let avgSpeed = '0';
    if (velocityHistory.length > 0) {
        const avgVelocity = velocityHistory.reduce((a, b) => a + b, 0) / velocityHistory.length;
        
        // Determine locale for speed units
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
        maxIntensity: Math.round(maxIntensity * 10)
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
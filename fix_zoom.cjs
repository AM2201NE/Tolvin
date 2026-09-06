const fs = require('fs');
let code = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const zoomFunctionStart = `const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {`;
const newZoomFunction = `const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    
    // Zoom toward cursor
    const scaleAmount = -e.deltaY * 0.005;
    const newScale = Math.max(0.1, Math.min(100, scale + scaleAmount));
    
    if (newScale !== scale) {
        // Calculate pointer position relative to container center
        const centerX = rect.width / 2;
        const centerY = rect.height / 2;
        
        const mouseX = e.clientX - rect.left - centerX;
        const mouseY = e.clientY - rect.top - centerY;
        
        // Update position to keep the point under the cursor stationary
        const scaleRatio = newScale / scale;
        
        const newPosX = mouseX - (mouseX - position.x) * scaleRatio;
        const newPosY = mouseY - (mouseY - position.y) * scaleRatio;
        
        setScale(newScale);
        setPosition({ x: newPosX, y: newPosY });
    }
  };`;

code = code.replace(/const handleWheel = \(e: React.WheelEvent<HTMLDivElement>\) => \{[\s\S]*?setScale\(Math\.max\(0\.2, Math\.min\(10, scale \+ scaleAmount\)\)\);\s*\};/, newZoomFunction);

// Increase scale min/max in other buttons
code = code.replace(/setScale\(s => Math\.max\(0\.2, s - 0\.1\)\)/g, "setScale(s => Math.max(0.1, s - Math.max(0.1, s * 0.1)))");
code = code.replace(/setScale\(s => Math\.min\(10, s \+ 0\.1\)\)/g, "setScale(s => Math.min(100, s + Math.max(0.1, s * 0.1)))");

fs.writeFileSync('components/AiChatWindow.tsx', code);
console.log("Zoom logic updated");

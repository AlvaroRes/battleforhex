import * as THREE from 'three';

// Mouse/touch input. Dragging rotates the camera (OrbitControls); a short
// press without movement is a click on a hex.
export class InputHandler {
    constructor(canvas, gameState, renderer) {
        this.canvas = canvas;
        this.gameState = gameState;
        this.renderer = renderer;
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this.down = null;

        canvas.addEventListener('pointermove', (e) => this.onMove(e));
        canvas.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch' }; });
        canvas.addEventListener('pointerup', (e) => this.onUp(e));
        canvas.addEventListener('pointerleave', () => this.gameState.handleHexHover(null));
        canvas.addEventListener('contextmenu', (e) => e.preventDefault());
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.gameState.clearSelection();
                this.gameState.buildMode = null;
                this.gameState.abilityMode = null;
                this.gameState.updateUI();
            }
        });
    }

    pick(event) {
        const rect = this.canvas.getBoundingClientRect();
        this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.mouse, this.renderer.camera);
        return this.renderer.pickHex(this.raycaster);
    }

    onMove(e) {
        this.gameState.handleHexHover(this.pick(e));
        this.canvas.style.cursor = this.gameState.hoveredHex ? 'pointer' : 'grab';
    }

    onUp(e) {
        if (!this.down || e.button !== 0) return;
        const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y);
        const limit = this.down.touch ? 12 : 6;
        this.down = null;
        if (moved > limit) return; // it was a camera drag
        const hex = this.pick(e);
        if (hex) this.gameState.handleHexClick(hex);
    }
}

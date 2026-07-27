import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';

export class Viewer {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private canvas: HTMLCanvasElement;
  private currentModel: THREE.Group | null = null;
  private wireframeMode = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    // Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f1117);

    // Camera
    this.camera = new THREE.PerspectiveCamera(
      45,
      canvas.clientWidth / canvas.clientHeight,
      0.1,
      10000
    );
    this.camera.position.set(100, 100, 100);

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setSize(canvas.clientWidth, canvas.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    // Controls
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;

    // Lights
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambientLight);

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight1.position.set(1, 1, 1);
    this.scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0xffffff, 0.4);
    dirLight2.position.set(-1, -0.5, -1);
    this.scene.add(dirLight2);

    // Grid
    const gridHelper = new THREE.GridHelper(1000, 20, 0x2d3148, 0x1a1d27);
    this.scene.add(gridHelper);

    // Axes
    const axesHelper = new THREE.AxesHelper(500);
    this.scene.add(axesHelper);

    // Resize handler
    window.addEventListener('resize', () => this.onResize());

    // Start animation loop
    this.animate();
  }

  private onResize() {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private animate = () => {
    requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  async loadObjFromString(objContent: string, name: string = 'model') {
    return new Promise<THREE.Group>((resolve, reject) => {
      const loader = new OBJLoader();
      try {
        const obj = loader.parse(objContent);
        obj.name = name;

        // Apply default material if needed
        obj.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            if (!child.material || Array.isArray(child.material) && child.material.length === 0) {
              child.material = new THREE.MeshStandardMaterial({
                color: 0x888888,
                roughness: 0.8,
                metalness: 0.2
              });
            }
          }
        });

        resolve(obj);
      } catch (error) {
        reject(error);
      }
    });
  }

  clearModel() {
    if (this.currentModel) {
      this.scene.remove(this.currentModel);
      this.currentModel = null;
    }
  }

  addModel(model: THREE.Group) {
    this.clearModel();
    this.currentModel = model;
    this.scene.add(model);
    this.fitCameraToModel();
  }

  private fitCameraToModel() {
    if (!this.currentModel) return;

    const box = new THREE.Box3().setFromObject(this.currentModel);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    const maxDim = Math.max(size.x, size.y, size.z);
    const fov = this.camera.fov * (Math.PI / 180);
    let cameraZ = Math.abs(maxDim / 2 / Math.tan(fov / 2));
    cameraZ *= 1.5; // Add margin

    this.camera.position.set(center.x + cameraZ * 0.5, center.y + cameraZ * 0.5, center.z + cameraZ);
    this.camera.lookAt(center);
    this.controls.target.copy(center);
    this.controls.update();
  }

  resetCamera() {
    if (this.currentModel) {
      this.fitCameraToModel();
    } else {
      this.camera.position.set(100, 100, 100);
      this.camera.lookAt(0, 0, 0);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    }
  }

  toggleWireframe() {
    this.wireframeMode = !this.wireframeMode;
    if (this.currentModel) {
      this.currentModel.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          if (Array.isArray(child.material)) {
            child.material.forEach(m => m.wireframe = this.wireframeMode);
          } else {
            child.material.wireframe = this.wireframeMode;
          }
        }
      });
    }
    return this.wireframeMode;
  }

  getWireframeMode() {
    return this.wireframeMode;
  }

  dispose() {
    this.renderer.dispose();
    this.controls.dispose();
  }
}

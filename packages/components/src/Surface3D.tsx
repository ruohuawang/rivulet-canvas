import React, { useEffect, useRef, useState } from 'react';
import type { Json, Variable } from '@rcp/protocol';
import type * as ThreeTypes from 'three';

interface Props {
  type: '3d.surface' | '3d.points' | '3d.axes';
  props: Record<string, Json>;
  variables: Record<string, Variable>;
  dark: boolean;
}

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

function staticProjection(freq: number, amplitude: number, dark: boolean): React.ReactElement {
  const N = 18;
  return (
    <svg viewBox="0 0 260 260" width="100%" height="100%" aria-label="Static 3D surface projection fallback">
      <rect width="260" height="260" fill="transparent" />
      {Array.from({ length: N }, (_, row) => (
        <polyline key={row} fill="none" stroke={dark ? '#79C0BE' : '#678F81'} strokeWidth={0.8} opacity={0.75}
          points={Array.from({ length: N + 1 }, (_, col) => {
            const i = row, j = col, u = (i / N) * 2 - 1, v = (j / N) * 2 - 1;
            const r = Math.hypot(u, v), z = amplitude * Math.sin(freq * r) / (1 + r);
            return `${(130 + (u - v) * 58).toFixed(1)},${(150 + (u + v) * 26 - z * 55).toFixed(1)}`;
          }).join(' ')} />
      ))}
      <text x="8" y="18" fontSize="10" fill={dark ? '#B4C4BC' : '#53665D'}>Static SVG fallback (WebGL unavailable)</text>
    </svg>
  );
}

/** Lazy-loaded Three.js scene with orbit controls, viewport pause and static fallback. */
export function Surface3D({ type, props, variables, dark }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'webgl' | 'fallback'>('webgl');
  const [error, setError] = useState<string | null>(null);
  const freqVar = typeof props.freqVar === 'string' ? props.freqVar : 'freq';
  const ampVar = typeof props.ampVar === 'string' ? props.ampVar : 'amplitude';
  const freq = Number(variables[freqVar]?.value ?? 2);
  const amp = Number(variables[ampVar]?.value ?? 0.6);
  const resolution = Math.min(80, Math.max(10, Number(props.resolution ?? 40)));
  const count = Math.min(500, Math.max(10, Number(props.count ?? 160)));
  const seed = Number(props.seed ?? 7);
  const extent = Number(props.extent ?? 2);

  useEffect(() => {
    if (!webglAvailable()) { setMode('fallback'); return; }
    let disposed = false;
    let frame = 0;
    let visible = true;
    let cleanup: (() => void) | null = null;
    const observer = typeof IntersectionObserver !== 'undefined' && hostRef.current
      ? new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? true; }, { threshold: 0.01 })
      : null;
    if (observer && hostRef.current) observer.observe(hostRef.current);

    (async () => {
      try {
        const THREE = await import('three');
        const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
        if (disposed || !hostRef.current) return;
        const host = hostRef.current;
        const width = Math.max(120, host.clientWidth), height = Math.max(120, host.clientHeight);
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        host.innerHTML = '';
        host.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
        camera.position.set(4.2, 3.2, 4.6);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        scene.add(new THREE.AmbientLight(0xffffff, 0.75));
        const light = new THREE.DirectionalLight(0xffffff, 0.85);
        light.position.set(4, 7, 5);
        scene.add(light);
        scene.add(new THREE.AxesHelper(extent));

        let geometry: ThreeTypes.BufferGeometry;
        let material: ThreeTypes.Material;
        if (type === '3d.surface') {
          const geo = new THREE.PlaneGeometry(4, 4, resolution, resolution);
          const pos = geo.attributes.position as ThreeTypes.BufferAttribute;
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i), y = pos.getY(i);
            const r = Math.hypot(x, y);
            pos.setZ(i, amp * Math.sin(freq * r) / (1 + r));
          }
          geo.computeVertexNormals();
          geometry = geo;
          material = new THREE.MeshStandardMaterial({ color: dark ? 0x79c0be : 0x6d9b8b, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.rotation.x = -Math.PI / 2;
          scene.add(mesh);
          const wire = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: dark ? 0xa4c7b7 : 0x477565, wireframe: true, transparent: true, opacity: 0.22 }));
          wire.rotation.x = -Math.PI / 2;
          scene.add(wire);
        } else if (type === '3d.points') {
          const positions = new Float32Array(count * 3);
          let s = seed >>> 0;
          const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
          for (let i = 0; i < count; i++) {
            positions[i * 3] = (rand() * 2 - 1) * 2;
            positions[i * 3 + 1] = (rand() * 2 - 1) * 2;
            positions[i * 3 + 2] = (rand() * 2 - 1) * 2;
          }
          geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
          material = new THREE.PointsMaterial({ size: 0.07, color: dark ? 0xa8bde2 : 0x6d8eaa });
          scene.add(new THREE.Points(geometry, material));
        } else {
          geometry = new THREE.BufferGeometry();
          material = new THREE.MeshBasicMaterial();
        }
        const loop = () => {
          if (disposed) return;
          frame = requestAnimationFrame(loop);
          if (!visible || document.hidden) return; // pause rendering outside viewport
          controls.update();
          renderer.render(scene, camera);
        };
        loop();
        cleanup = () => {
          cancelAnimationFrame(frame);
          controls.dispose();
          geometry.dispose();
          material.dispose();
          renderer.dispose();
          host.innerHTML = '';
        };
      } catch (e) {
        if (!disposed) { setMode('fallback'); setError((e as Error).message); }
      }
    })();
    return () => { disposed = true; observer?.disconnect(); cleanup?.(); };
  }, [type, freq, amp, resolution, count, seed, extent, dark]);

  if (mode === 'fallback') {
    return <div style={{ width: '100%', height: '100%' }} data-3d-fallback="true">{staticProjection(freq, amp, dark)}{error ? <div className="rc-label">{error}</div> : null}</div>;
  }
  return <div ref={hostRef} style={{ width: '100%', height: '100%', minHeight: 120 }} data-3d-mode="webgl" />;
}

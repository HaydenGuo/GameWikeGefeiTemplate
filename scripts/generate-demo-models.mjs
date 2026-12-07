// Original template demonstration meshes, released under this repository's MIT license.
// Regenerate with node scripts/generate-demo-models.mjs.
import { mkdir, writeFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// The exporter uses the browser FileReader API for its binary buffer.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};
const steel = new THREE.MeshStandardMaterial({ color:0xa9c4da, metalness:.72, roughness:.26 });
const gold = new THREE.MeshStandardMaterial({ color:0xd5a951, metalness:.7, roughness:.28 });
const leather = new THREE.MeshStandardMaterial({ color:0x29364f, metalness:.1, roughness:.8 });
const crystal = new THREE.MeshStandardMaterial({ color:0x548aff, emissive:0x1747aa, emissiveIntensity:.6, metalness:.3, roughness:.18 });
function add(group, geometry, material, x, y, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  group.add(mesh);
  return mesh;
}
function bladeShape(points, depth) {
  const shape = new THREE.Shape();
  points.forEach(([x, y], index) => index ? shape.lineTo(x, y) : shape.moveTo(x, y));
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled:true, bevelSize:.025, bevelThickness:.025, bevelSegments:1, steps:1 });
}
function sword() {
  const group = new THREE.Group();
  add(group, bladeShape([[-.12,-.35],[-.19,.9],[0,1.5],[.19,.9],[.12,-.35]], .075), steel, 0, 0, -.038);
  add(group, new THREE.BoxGeometry(.035,1.35,.09), gold, 0,.35,0);
  const guard = add(group, new THREE.BoxGeometry(.85,.11,.18), gold,0,-.4);
  guard.rotation.z = -.07;
  add(group,new THREE.CylinderGeometry(.075,.075,.55,12),leather,0,-.75);
  for (let i = 0; i < 6; i++) add(group,new THREE.TorusGeometry(.078,.014,6,16),gold,0,-.52-i*.08).rotation.x=Math.PI/2;
  add(group,new THREE.OctahedronGeometry(.14),gold,0,-1.08);
  add(group,new THREE.OctahedronGeometry(.105),crystal,0,-.4,.14);
  return group;
}
function axe() {
  const group = new THREE.Group();
  add(group,new THREE.CylinderGeometry(.055,.075,2.4,12),leather,0,0);
  add(group,new THREE.CylinderGeometry(.09,.09,.4,12),gold,0,.82);
  const points = [[.04,.65],[.55,.95],[.7,.48],[.57,.08],[.35,.25],[.04,.32]];
  add(group,bladeShape(points,.12),steel,0,0,-.06);
  add(group,bladeShape(points.map(([x,y])=>[-x,y]),.12),steel,0,0,-.06);
  add(group,new THREE.OctahedronGeometry(.18),crystal,0,.55,.12);
  add(group,new THREE.ConeGeometry(.12,.3,6),gold,0,1.3);
  add(group,new THREE.OctahedronGeometry(.12),gold,0,-1.2);
  for (let i=0;i<5;i++) add(group,new THREE.TorusGeometry(.075,.014,6,16),gold,0,-.5-i*.12).rotation.x=Math.PI/2;
  return group;
}
await mkdir('public/models', { recursive:true });
for (const [name, model] of [['template-sword',sword()],['template-axe',axe()]]) {
  const data = await new GLTFExporter().parseAsync(model, { binary:true });
  await writeFile(`public/models/${name}.glb`, Buffer.from(data));
  console.log(`Generated ${name}.glb (${data.byteLength} bytes)`);
}

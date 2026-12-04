import './style.css';
import { mat3, mat4 } from 'gl-matrix';
import { ATTRIB, createFixedFunction, LIGHTING, TEXTURE_2D, FOG  } from './vendor/ff/ff';
import type { MeshData } from './geometry/types';
import type { Material, SceneNode } from './scene/sceneNode';
import { traverse } from './scene/sceneNode';
import { buildTankTree } from './scene/tankTree.ts';
import type {AABB} from './physics/aabb.ts';
import {checkAABB, createAABB} from './physics/aabb.ts';
import {
  CANVAS_HEIGHT, CANVAS_WIDTH, CLEAR_COLOR,
  TABLE, TABLE_INDEX,
  NORMAL_OFFSET_BYTES, STRIDE_BYTES, UV_OFFSET_BYTES,
  BODY_HEIGHT, BODY_DEPTH,
  TURRET_RADIUS, CANNON_RADIUS, CANNON_LENGTH, BULLET_RADIUS,
  INITIAL_ELEVATION,
  BAR_WIDTH, BAR_HEIGHT, BAR_DEPTH,
  FORCE_MULTIPLIERS,
  MIN_ELEVATION, MAX_ELEVATION, ELEVATION_SPEED,
  BASE_SPEED, GRAVITY,
  MOVE_SPEED, TURN_SPEED, TURRET_TURN_SPEED, MAX_TURRET_YAW,
  ARENA_MIN_X, ARENA_MAX_X, ARENA_MIN_Z, ARENA_MAX_Z,
} from './constants';
import { createBox } from './geometry/box';
import { createCylinder } from './geometry/cylinder';
import { createSphere } from './geometry/sphere';
import { loadTexture } from './textures/loadTexture';

type FF = ReturnType<typeof createFixedFunction>;
const MAX_DT = 0.1;

let texBody: WebGLTexture;
let texGround: WebGLTexture;

let projection3D = mat4.create();
let gl: WebGL2RenderingContext;
let ff: FF;

//Estado del juego
const state = {
  cameraMode: 'third' as 'third' | 'top' | 'first',
  bodyPos: [0, 0] as [number, number],
  score: 0,
  bodyYaw: 0,
  turretYaw: 0,
  elev: INITIAL_ELEVATION,
  force: 1,
  colorIndex: 0, 
  bullet: {
    status: 'ready' as 'ready' | 'flying',
    pos: [0, 0, 0] as [number, number, number],
    vel: [0, 0, 0] as [number, number, number],
  },
  bodyY: 0,
  velY: 0,
  isFalling: false,
  wheelAngles: { left: 0, right: 0 },
};

// Tamaños y posiciones de las cajas Sci-Fi
const wallMeshSize: [number, number, number] = [2, 2, 2]; // 2x2x2

const obstacles: { pos: [number, number, number], alive: boolean }[] = [
  { pos: [-3, 0.5, -8], alive: true },
  { pos: [ 3, 0.5, -12], alive: true },
  { pos: [ 0, 0.5, -18], alive: true },
];

const objectives: { pos: [number, number, number]; alive: boolean }[] = [
  { pos: [-3.0, 2.9,  -8.0], alive: true },
  { pos: [ 0.5, 3.7, -15.5], alive: true },
  { pos: [ 2.5, 1.3,  -4.5], alive: true },
];

const bushes: { pos: [number, number, number] }[] = [
  { pos: [-4.0, 1.0, -5.0] },
  { pos: [ 3.5, 1.0, -3.0] },
  { pos: [-1.5, 1.0, -12.0] },
  { pos: [ 1.0, 1.0, -18.0] },
  { pos: [-3.0, 1.0, -15.0] },
  { pos: [ 4.0, 1.0, -10.0] },
];

// Materiales
const MAT_BODY:      Material = { ambient: [0.15, 0.25, 0.10, 1], diffuse: [0.35, 0.55, 0.20, 1] };
const MAT_TURRET:    Material = { ambient: [0.12, 0.20, 0.08, 1], diffuse: [0.30, 0.50, 0.18, 1] };
const MAT_CANNON:    Material = { ambient: [0.10, 0.10, 0.10, 1], diffuse: [0.25, 0.25, 0.25, 1] };
const MAT_BULLET:    Material = { ambient: [0.02, 0.02, 0.02, 1], diffuse: [0.05, 0.05, 0.05, 1] };
const MAT_GROUND:    Material = { ambient: [0.20, 0.15, 0.10, 1], diffuse: [0.55, 0.45, 0.30, 1] };
const MAT_OBJECTIVE: Material = { ambient: [0.30, 0.05, 0.05, 1], diffuse: [0.85, 0.20, 0.20, 1] };
const MAT_BAR_ON:    Material = { ambient: [0.10, 0.40, 0.10, 1], diffuse: [0.20, 0.90, 0.20, 1] };
const MAT_BAR_OFF:   Material = { ambient: [0.05, 0.10, 0.05, 1], diffuse: [0.10, 0.20, 0.10, 1] };
const MAT_SKY: Material = {
  ambient: [1, 1, 1, 1],
  diffuse: [1, 1, 1, 1],
};
// Material para las cajas/paredes de madera
const MAT_WALL: Material = { 
  ambient: [0.30, 0.15, 0.05, 1], // Marron oscuro (sombra)
  diffuse: [0.65, 0.40, 0.20, 1]  // Marron claro / madera (luz)
};
// Paleta de colores para el tanque
const TANK_COLORS: Material[] = [
  MAT_BODY, // Verde original
  { ambient: [0.2, 0.05, 0.05, 1], diffuse: [0.9, 0.2, 0.2, 1] }, // Rojo
  { ambient: [0.05, 0.05, 0.2, 1], diffuse: [0.2, 0.4, 0.9, 1] }, // Azul
  { ambient: [0.2, 0.2, 0.05, 1], diffuse: [0.9, 0.9, 0.2, 1] }, // Amarillo
];
// Construimos el arbol
const tank = buildTankTree();

interface MeshBundle { vao: WebGLVertexArrayObject; indexCount: number; }
const meshRegistry = new Map<MeshData, MeshBundle>();

// Meshes
let bodyMesh: MeshData;
let wheelMesh: MeshData;
let turretMesh: MeshData;
let cannonMesh: MeshData;
let barMesh: MeshData;
let bulletMesh: MeshData;
let objectiveMesh: MeshData;
let texObjective:WebGLTexture;
let texMetal: WebGLTexture;
let groundMesh: MeshData;
let texSky: WebGLTexture;
let skyMesh: MeshData;
let bushMesh:MeshData;
let texBush: WebGLTexture;
let crosshairMesh: MeshData;
let wallMesh: MeshData;

// Audio gracioso
const FAH = new Audio('/src/FAH.m4a');

// Entrada 
const keys = {
  forward: false, backward: false,
  rotateLeft: false, rotateRight: false,
  turretLeft: false, turretRight: false,
  elevateUp: false, elevateDown: false,
};
const KEYMAP: Record<string, keyof typeof keys> = {
  KeyW: 'forward',   KeyS: 'backward',
  KeyA: 'rotateLeft', KeyD: 'rotateRight',
  ArrowLeft: 'turretLeft', ArrowRight: 'turretRight',
  ArrowUp: 'elevateUp',    ArrowDown: 'elevateDown',
};

window.addEventListener('keydown', (e) => {
  const action = KEYMAP[e.code];
  if (action) { keys[action] = true; e.preventDefault(); return; }
  if (e.repeat) return;
  switch (e.code) {
    case 'Space':  fireBullet(); e.preventDefault(); break;
    case 'Digit1': state.force = 1; break;
    case 'Digit2': state.force = 2; break;
    case 'Digit3': state.force = 3; break;
    case 'KeyF':   state.force = (state.force % 3) + 1; break;
    case 'KeyR':   resetGame(); break;
    case 'KeyC':
      if (state.cameraMode === 'third') state.cameraMode = 'top';
      else if (state.cameraMode === 'top') state.cameraMode = 'first';
      else state.cameraMode = 'third';
      break;
    case 'KeyV':
      state.colorIndex = (state.colorIndex + 1) % TANK_COLORS.length;
      break;
  }
  
});
window.addEventListener('keyup', (e) => {
  const action = KEYMAP[e.code];
  if (action) { keys[action] = false; e.preventDefault(); }
});

// Helpers de disparo
function getCannonDirection(): [number, number, number] {
  const totalYaw = state.bodyYaw + state.turretYaw;
  const cosElev = Math.cos(state.elev);
  return [
    -cosElev * Math.sin(totalYaw),
     Math.sin(state.elev),
    -cosElev * Math.cos(totalYaw),
  ];
}
function getCannonTipWorld(): [number, number, number] {
  const totalYaw = state.bodyYaw + state.turretYaw;
  const cosElev = Math.cos(state.elev);
  const L = CANNON_LENGTH;
  return [
    state.bodyPos[0] - L * cosElev * Math.sin(totalYaw),
    BODY_HEIGHT + L * Math.sin(state.elev),
    state.bodyPos[1] - L * cosElev * Math.cos(totalYaw),
  ];
}
function fireBullet(): void {
  if (state.bullet.status !== 'ready') return;
  const speed = BASE_SPEED * FORCE_MULTIPLIERS[state.force - 1];
  const dir = getCannonDirection();
  const tip = getCannonTipWorld();
  state.bullet.pos = [tip[0], tip[1], tip[2]];
  state.bullet.vel = [dir[0] * speed, dir[1] * speed, dir[2] * speed];
  state.bullet.status = 'flying';
}
function resetGame(): void {
  state.bodyPos = [0, 0];
  state.bodyYaw = 0;
  state.turretYaw = 0;
  state.elev = INITIAL_ELEVATION;
  state.force = 1;
  state.bullet.status = 'ready';
  state.bullet.pos = [0, 0, 0];
  state.bullet.vel = [0, 0, 0];
  state.score = 0;
  state.colorIndex = 0;
  for (const obj of objectives) obj.alive = true;
  for (const obs of obstacles) obs.alive = true;

  state.bodyY = 0;
  state.velY = 0;
  state.isFalling = false;
  state.wheelAngles.left = 0;
  state.wheelAngles.right = 0;
}

// Update
function update(dt: number): void {
  const forwardX = -Math.sin(state.bodyYaw);
  const forwardZ = -Math.cos(state.bodyYaw);

  let move = 0;
  if (keys.forward)  move += 1;
  if (keys.backward) move -= 1;
  state.bodyPos[0] += forwardX * move * MOVE_SPEED * dt;
  state.bodyPos[1] += forwardZ * move * MOVE_SPEED * dt;

  let turn = 0;
  if (keys.rotateLeft)  turn += 1;
  if (keys.rotateRight) turn -= 1;
  state.bodyYaw += turn * TURN_SPEED * dt;

  const wheelRadius = 0.16;
  const linearStep = (move * MOVE_SPEED * dt) / wheelRadius;
  const turnStep = (turn * TURN_SPEED * dt) / wheelRadius;

  state.wheelAngles.left += linearStep - turnStep;
  state.wheelAngles.right += linearStep + turnStep;  

  let turretTurn = 0;
  if (keys.turretLeft)  turretTurn += 1;
  if (keys.turretRight) turretTurn -= 1;
  state.turretYaw += turretTurn * TURRET_TURN_SPEED * dt;
  state.turretYaw = Math.max(-MAX_TURRET_YAW, Math.min(MAX_TURRET_YAW, state.turretYaw));

  let de = 0;
  if (keys.elevateUp)   de += 1;
  if (keys.elevateDown) de -= 1;
  state.elev += de * ELEVATION_SPEED * dt;
  state.elev = Math.max(MIN_ELEVATION, Math.min(MAX_ELEVATION, state.elev));
  
  const edgeMargin = 0.6;

  const outOfBounds =
    state.bodyPos[0] < ARENA_MIN_X - edgeMargin ||
    state.bodyPos[0] > ARENA_MAX_X + edgeMargin ||
    state.bodyPos[1] < ARENA_MIN_Z - edgeMargin ||
    state.bodyPos[1] > ARENA_MAX_Z + edgeMargin;

  if (outOfBounds) {
    state.isFalling = true;
  }

  const FALL_RESET_Y = -18;

  if (state.isFalling) {
    state.velY -= GRAVITY * dt;
    state.bodyY += state.velY * dt;

    if (state.bodyY <= FALL_RESET_Y) {
      resetGame();
      return;
    }
  }  

if (state.bullet.status === 'ready') {
    const tip = getCannonTipWorld();
    state.bullet.pos[0] = tip[0];
    state.bullet.pos[1] = tip[1] + state.bodyY;
    state.bullet.pos[2] = tip[2];
  } else {
    state.bullet.vel[1] -= GRAVITY * dt;
    state.bullet.pos[0] += state.bullet.vel[0] * dt;
    state.bullet.pos[1] += state.bullet.vel[1] * dt;
    state.bullet.pos[2] += state.bullet.vel[2] * dt;

    // Obstáculos
    for (const obs of obstacles) {
      if (!obs.alive) continue;

      // AABB de la bala
      const bulletAABB = createAABB(state.bullet.pos, [BULLET_RADIUS * 2, BULLET_RADIUS * 2, BULLET_RADIUS * 2]);
      const obsAABB = createAABB(obs.pos, wallMeshSize);

      if (checkAABB(bulletAABB, obsAABB).hit) {
        obs.alive = false; // Destruimos la caja
        state.bullet.status = 'ready';
        state.score += 5; // Puntos extra
        break;
      }
    }

    // Objetivos
    for (const obj of objectives) {
      if (!obj.alive) continue;
      const dx = state.bullet.pos[0] - obj.pos[0];
      const dy = state.bullet.pos[1] - obj.pos[1];
      const dz = state.bullet.pos[2] - obj.pos[2];
      const collisionDist = BULLET_RADIUS + 0.5;
      if (dx * dx + dy * dy + dz * dz <= collisionDist * collisionDist) {
        obj.alive = false;
        state.bullet.status = 'ready';
        state.score += 10;
        break;
      }
    }

    // Solo choca con el suelo en y = BULLET_RADIUS si está sobre la arena
    const bulletOverGround =
      state.bullet.pos[0] >= ARENA_MIN_X &&
      state.bullet.pos[0] <= ARENA_MAX_X &&
      state.bullet.pos[2] >= ARENA_MIN_Z &&
      state.bullet.pos[2] <= ARENA_MAX_Z;

    if (state.bullet.status === 'flying' && bulletOverGround && state.bullet.pos[1] <= BULLET_RADIUS) {
      state.bullet.pos[1] = BULLET_RADIUS;
      state.bullet.status = 'ready';
      FAH.play().catch((err) => console.warn('Audio bloqueado:', err));
    }

    // Si cae fuera del suelo y llega abajo, libera el proyectil
    if (state.bullet.status === 'flying' && state.bullet.pos[1] <= -18) {
      state.bullet.status = 'ready';
    }
  }

  //Colision del Tanque con obstaculos

  // Calculamos el AABB del tanque 
  const halfWidth = 0.5;
  const halfDepth = 0.4;

  // Revisamos colision contra cada obstaculo vivo
  for (const obs of obstacles) {
    if (!obs.alive) continue;

    const cosYaw = Math.abs(Math.cos(state.bodyYaw));
    const sinYaw = Math.abs(Math.sin(state.bodyYaw));
    const extentX = halfWidth * cosYaw + halfDepth * sinYaw;
    const extentZ = halfWidth * sinYaw + halfDepth * cosYaw;
  
    const tankAABB: AABB = {
      min: [state.bodyPos[0] - extentX, 0.0, state.bodyPos[1] - extentZ],
      max: [state.bodyPos[0] + extentX, 1.2, state.bodyPos[1] + extentZ]
    };
    
    const obsAABB = createAABB(obs.pos, wallMeshSize);
    
    const collision = checkAABB(tankAABB, obsAABB);
    if (collision.hit) {
      
      state.bodyPos[0] += collision.normal[0];
      state.bodyPos[1] += collision.normal[2]; 
    }
  }
}

function updateTreeFromState(): void {
  tank.root.position = [state.bodyPos[0], state.bodyY, state.bodyPos[1]];
  tank.root.rotation = [0, state.bodyYaw, 0];
  tank.turretPivot.rotation = [0, state.turretYaw, 0];
  tank.cannonPivot.rotation = [state.elev - Math.PI / 2, 0, 0];

  tank.body.material = TANK_COLORS[state.colorIndex];
  tank.turretSphere.material = TANK_COLORS[state.colorIndex];

  for (let i = 0; i < tank.forceBars.length; i++) {
    tank.forceBars[i].material = i < state.force ? MAT_BAR_ON : MAT_BAR_OFF;
  }

  for (const wheel of tank.wheels) {
    const isRight = wheel.name.includes('_R_');
    const angle = isRight ? state.wheelAngles.right : state.wheelAngles.left;
    wheel.rotation = [0, angle, 0];
  }
}

const cameraView = mat4.create();
const currentCameraPos: [number, number, number] = [0, 0, 0]; 

function updateCamera(): void {
  const [x, z] = state.bodyPos;

  if (state.cameraMode === 'third') {
    const distance = 8;
    const height = 4;
    
    currentCameraPos[0] = x + Math.sin(state.bodyYaw) * distance;
    currentCameraPos[1] = height;
    currentCameraPos[2] = z + Math.cos(state.bodyYaw) * distance;
    
    mat4.lookAt(
      cameraView,
      currentCameraPos,
      [x, 1.0, z],
      [0, 1, 0]
    );

  } else if (state.cameraMode === 'top') {
    currentCameraPos[0] = x;
    currentCameraPos[1] = 18;
    currentCameraPos[2] = z + 0.01;
    
    mat4.lookAt(
      cameraView,
      currentCameraPos,
      [x, 0, z],
      [0, 1, 0]
    );

  } else if (state.cameraMode === 'first') {
    const tip = getCannonTipWorld();
    const dir = getCannonDirection();
    
    currentCameraPos[0] = tip[0];
    currentCameraPos[1] = tip[1];
    currentCameraPos[2] = tip[2];
    
    mat4.lookAt(
      cameraView,
      currentCameraPos,
      [tip[0] + dir[0], tip[1] + dir[1], tip[2] + dir[2]],
      [0, 1, 0]
    );
  }
  ff.setViewMatrix(cameraView);
}

const tmpBillboardMatrix = mat4.create();

function drawBillboard(
  mesh: MeshData, 
  material: Material, 
  texture: WebGLTexture, 
  pos: [number, number, number], 
  camPos: [number, number, number]
): void {
  const bundle = meshRegistry.get(mesh);
  if (!bundle) return;

  // Calcular el angulo hacia la camara 
  const dx = camPos[0] - pos[0];
  const dz = camPos[2] - pos[2];
  const angle = Math.atan2(dx, dz);

  // Construir la matriz
  mat4.identity(tmpBillboardMatrix);
  mat4.translate(tmpBillboardMatrix, tmpBillboardMatrix, pos);
  mat4.rotateY(tmpBillboardMatrix, tmpBillboardMatrix, angle);

  //Bindear textura y dibujar
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  ff.enable(TEXTURE_2D);
  ff.setMaterial(material);
  ff.setModelMatrix(tmpBillboardMatrix);
  mat3.normalFromMat4(tmpNormal, tmpBillboardMatrix);
  ff.setNormalMatrix(tmpNormal);

  gl.bindVertexArray(bundle.vao);
  ff.drawElements(gl.TRIANGLES, bundle.indexCount, gl.UNSIGNED_SHORT, 0);
}

//Render
const tmpModel  = mat4.create();
const tmpNormal = mat3.create();

function registerMesh(mesh: MeshData): void {
  const vao = gl.createVertexArray();
  if (!vao) throw new Error('createVertexArray failed');
  gl.bindVertexArray(vao);

  const vbo = gl.createBuffer();
  if (!vbo) throw new Error('createBuffer failed');
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);

  const ibo = gl.createBuffer();
  if (!ibo) throw new Error('createBuffer failed');
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

  gl.enableVertexAttribArray(ATTRIB.POSITION);
  gl.vertexAttribPointer(ATTRIB.POSITION, 3, gl.FLOAT, false, STRIDE_BYTES, 0);
  gl.enableVertexAttribArray(ATTRIB.NORMAL);
  gl.vertexAttribPointer(ATTRIB.NORMAL, 3, gl.FLOAT, false, STRIDE_BYTES, NORMAL_OFFSET_BYTES);
  gl.enableVertexAttribArray(ATTRIB.UV);
  gl.vertexAttribPointer(ATTRIB.UV, 2, gl.FLOAT, false, STRIDE_BYTES, UV_OFFSET_BYTES);

  gl.bindVertexArray(null);
  meshRegistry.set(mesh, { vao, indexCount: mesh.indices.length });
}

function drawNode(node: SceneNode, world: mat4, texture: WebGLTexture | null = null): void {
  if (!node.mesh || !node.material) return;
  const bundle = meshRegistry.get(node.mesh);
  if (!bundle) return;

  if (texture) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    ff.enable(TEXTURE_2D);
  } else {
    ff.disable(TEXTURE_2D);
  }

  ff.setMaterial(node.material);
  ff.setModelMatrix(world);
  mat3.normalFromMat4(tmpNormal, world);
  ff.setNormalMatrix(tmpNormal);

  gl.bindVertexArray(bundle.vao);
  ff.drawElements(gl.TRIANGLES, bundle.indexCount, gl.UNSIGNED_SHORT, 0);
}

function drawMeshAt(mesh: MeshData, material: Material, pos: [number, number, number], texture: WebGLTexture | null = null): void {
  const bundle = meshRegistry.get(mesh);
  if (!bundle) return;

  if (texture) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    ff.enable(TEXTURE_2D);
  } else {
    ff.disable(TEXTURE_2D);
  }

  mat4.identity(tmpModel);
  mat4.translate(tmpModel, tmpModel, pos);
  ff.setMaterial(material);
  ff.setModelMatrix(tmpModel);
  mat3.normalFromMat4(tmpNormal, tmpModel);
  ff.setNormalMatrix(tmpNormal);

  gl.bindVertexArray(bundle.vao);
  ff.drawElements(gl.TRIANGLES, bundle.indexCount, gl.UNSIGNED_SHORT, 0);
}

function renderUI(): void {
  //Configurar estado 2D
  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  
  ff.disable(LIGHTING);
  ff.disable(FOG);
  ff.setProjectionMatrix(uiProjection);
  ff.setViewMatrix(mat4.create());

  // Font Mapping
  let camName = "3ra Persona";
  if (state.cameraMode === 'top') camName = "Cenital";
  if (state.cameraMode === 'first') camName = "1ra Persona";
  drawText(camName, 20, 20, 1.0, [1, 1, 1, 1]); // Texto blanco

  // Puntaje 
  const scoreText = `Puntos: ${state.score}`;
  let textWidth = 0;
  for (let i = 0; i < scoreText.length; i++) {
    if (scoreText.charCodeAt(i) === 32) {
      textWidth += (CELL_W * 1.0) * 0.5; 
    } else {
      textWidth += CELL_W * 1.0;         
    }
  }
  const scoreX = (CANVAS_WIDTH / 2) - (textWidth / 2);
  drawText(scoreText, scoreX, 20, 1.0, [1, 1, 0, 1]); 

  // Fuerza 
  const forceText = `Fuerza: ${state.force}`;
  drawText(forceText, CANVAS_WIDTH - 300, 20, 1.0, [0, 1, 1, 1]); 

  // Dibujar Mira 
  if (state.cameraMode === 'first') {
    drawMeshAt(
      crosshairMesh, 
      MAT_SKY, 
      [CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2, 0], 
      texCrosshair
    );
  }

  // Restaurar estado 3D
  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  ff.enable(LIGHTING);
  ff.enable(FOG);
  ff.setColor([1, 1, 1, 1]); 
}

function render(): void {
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  ff.setProjectionMatrix(projection3D);
  ff.setViewMatrix(cameraView);

  // Skybox
  ff.disable(LIGHTING);
  ff.disable(FOG); 
  gl.disable(gl.CULL_FACE);
  gl.depthMask(false);
  
  drawMeshAt(skyMesh, MAT_SKY, currentCameraPos, texSky);
  // Scena 3d
  gl.depthMask(true);
  gl.enable(gl.CULL_FACE);
  ff.enable(LIGHTING); 
  ff.enable(FOG);
  
  drawMeshAt(groundMesh, MAT_GROUND, [0, 0, 0], texGround);
  
  for (const obj of objectives) {
    if (!obj.alive) continue;
    drawMeshAt(objectiveMesh, MAT_OBJECTIVE, obj.pos, texObjective);
  }

  for (const obs of obstacles) {
    if (!obs.alive) continue;
    drawMeshAt(wallMesh, MAT_WALL, obs.pos, texWall); 
  }

  traverse(tank.root, (node, world) => {
    let tex = null;
    if (node === tank.body) tex = texBody;
    else if (node === tank.turretSphere) tex = texMetal;
    else if (node === tank.cannonBarrel) tex = texMetal;
    else if (tank.wheels.includes(node)) tex = texMetal;
    
    drawNode(node, world, tex);
  });

  drawMeshAt(bulletMesh, MAT_BULLET, state.bullet.pos, null);

  // Arbustos
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false); 

  const MAT_BUSH: Material = { 
    ambient: [0.8, 0.8, 0.8, 1], 
    diffuse: [1, 1, 1, 1] 
  };

  for (const bush of bushes) {
    drawBillboard(bushMesh, MAT_BUSH, texBush, bush.pos, currentCameraPos);
  }

  // Restauramos el estado normal de WebGL
  gl.depthMask(true);
  gl.disable(gl.BLEND);

  renderUI();

}

// UI 
let texFont: WebGLTexture;
let texCrosshair: WebGLTexture;
let uiProjection = mat4.create();
let texWall: WebGLTexture;

// Buffers para el texto 
let textVbo: WebGLBuffer;
let textIbo: WebGLBuffer;
let textVao: WebGLVertexArrayObject;

const ATLAS_W = 512; 
const ATLAS_H = 512;
const CELL_W = 32;  
const CELL_H = 32;  
const COLS = 16;    
const FIRST_CODE = 0;

function setupUI(): void {
  // Matriz ortografica
  uiProjection = mat4.ortho(mat4.create(), 0, CANVAS_WIDTH, CANVAS_HEIGHT, 0, -1, 1);

  // Buffer para el texto
  textVbo = gl.createBuffer()!;
  textIbo = gl.createBuffer()!;
  textVao = gl.createVertexArray()!;
  
  gl.bindVertexArray(textVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, textVbo);
  gl.enableVertexAttribArray(ATTRIB.POSITION);
  gl.vertexAttribPointer(ATTRIB.POSITION, 2, gl.FLOAT, false, 4 * 4, 0); 
  gl.enableVertexAttribArray(ATTRIB.UV);
  gl.vertexAttribPointer(ATTRIB.UV, 2, gl.FLOAT, false, 4 * 4, 2 * 4);    
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, textIbo);
  gl.bindVertexArray(null);
}

// Funcion para calcular las coordenadas UV de una letra en el atlas
function glyphUV(code: number): [number, number, number, number] {
  const index = code - FIRST_CODE;
  const col = index % COLS;
  const row = Math.floor(index / COLS);
  const s0 = (col * CELL_W) / ATLAS_W;
  const s1 = ((col + 1) * CELL_W) / ATLAS_W;
  const t1 = 1 - (row * CELL_H) / ATLAS_H;
  const t0 = 1 - ((row + 1) * CELL_H) / ATLAS_H;
  return [s0, t0, s1, t1];
}

// Construye la geometria del texto en el buffer dinamico
function buildText(text: string, x: number, y: number, scale: number): number {
  const vertices: number[] = [];
  const indices: number[] = [];
  let currentX = x;
  const w = CELL_W * scale;
  const h = CELL_H * scale;
  
  // Variable para contar los vertices reales generados 
  let vertexIndex = 0; 

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 32) { // Espacio
      currentX += w * 0.5;
      continue;
    }

    const [s0, t0, s1, t1] = glyphUV(code);
    const v = vertexIndex; 

    vertices.push(
      currentX,     y + h, s0, t0, 
      currentX + w, y + h, s1, t0, 
      currentX + w, y,     s1, t1, 
      currentX,     y,     s0, t1  
    );
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
    
    vertexIndex += 4; 
    currentX += w;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, textVbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, textIbo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.DYNAMIC_DRAW);

  return indices.length;
}
// Dibuja un texto en pantalla
function drawText(text: string, x: number, y: number, scale: number, color: [number, number, number, number]): void {
  if (text.length === 0) return;
  const count = buildText(text, x, y, scale);
  
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texFont);
  ff.enable(TEXTURE_2D);
  
  ff.setColor(color); 
  ff.setModelMatrix(mat4.create()); 
  
  gl.bindVertexArray(textVao);
  ff.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
}

// Setup 
function getContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const ctx = canvas.getContext('webgl2');
  if (!ctx) throw new Error('WebGL2 is not available.');
  return ctx;
}

function setupState(canvas: HTMLCanvasElement): void {
  canvas.width  = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(...CLEAR_COLOR);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
}

function setupScene(): void {
  ff.enable(LIGHTING);
  ff.setGlobalAmbient([0.2, 0.2, 0.2, 1]);
  ff.setLight(0, { position: [1, 1, 0.5, 0], diffuse: [1, 1, 1, 1] });
  ff.enableLight(0);

  ff.setFog({
    color: [0.0, 0.0, 0.02, 1], // Azul/negro 
    start: 15,                 
    end: 40                     
  });

  // Proyeccion
  mat4.perspective(projection3D, Math.PI / 4, CANVAS_WIDTH / CANVAS_HEIGHT, 0.1, 100);
  ff.setProjectionMatrix(projection3D);
}

function setupMeshes(): void {
  //creamos las meshes
  bodyMesh      = createBox(1.0, BODY_HEIGHT, BODY_DEPTH);
  turretMesh    = createSphere(TURRET_RADIUS, 24, 32);
  cannonMesh    = createCylinder(CANNON_RADIUS, CANNON_LENGTH, 15);
  barMesh       = createBox(BAR_WIDTH, BAR_HEIGHT, BAR_DEPTH);
  bulletMesh    = createSphere(BULLET_RADIUS, 16, 24);
  objectiveMesh = createSphere(0.5, 24, 32);
  groundMesh    = { vertices: TABLE, indices: TABLE_INDEX };
  skyMesh = createBox(80, 80, 80);
  bushMesh = createBox(2.0, 2.0, 0.01);
  crosshairMesh = createBox(92, 92, 0.01);
  wallMesh = createBox(1, 1, 1);
  wheelMesh = createCylinder(0.16, 0.14, 18);

  registerMesh(crosshairMesh);
  registerMesh(bushMesh);
  registerMesh(skyMesh);
  registerMesh(wallMesh);
  registerMesh(wheelMesh);

  [bodyMesh, turretMesh, cannonMesh, barMesh, bulletMesh, objectiveMesh, groundMesh]
    .forEach(registerMesh);

  // Conectar meshes y materiales al arbol del tanque
  tank.body.mesh = bodyMesh;
  tank.body.material = MAT_BODY;
  tank.turretSphere.mesh = turretMesh;
  tank.turretSphere.material = MAT_TURRET;
  tank.cannonBarrel.mesh = cannonMesh;
  tank.cannonBarrel.material = MAT_CANNON;
  tank.forceBars.forEach((bar) => { bar.mesh = barMesh; });
  tank.wheels.forEach((wheel) => { wheel.mesh = wheelMesh; wheel.material = MAT_CANNON; });
}

async function run(canvas: HTMLCanvasElement): Promise<void>  {
  gl = getContext(canvas);
  ff = createFixedFunction(gl, { debug: true });

  setupState(canvas);
  setupScene();
  setupMeshes();
  setupUI();

  // Cargamos imagenes
  texFont = await loadTexture(gl, '/textures/font.png');
  texMetal = await loadTexture(gl, '/textures/metal.png');
  texBody = texMetal;
  texObjective = texMetal;
  texGround = await loadTexture(gl, '/textures/floor.png');
  texSky = await loadTexture(gl, '/textures/sky.png');
  texBush = await loadTexture(gl, '/textures/bush.png');
  texCrosshair = await loadTexture(gl, '/textures/crosshair.png');
  texWall = await loadTexture(gl, './textures/wall.png');
  
  //Actualizamos
  let last: number | null = null;
  function frame(now: number): void {
    if (last === null) last = now;
    const dt = Math.min((now - last) / 1000, MAX_DT);
    last = now;

    update(dt);
    updateTreeFromState();
    updateCamera();
    render();

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// Bootstrap
const canvas = document.createElement('canvas');
document.getElementById('stage')!.append(canvas);
run(canvas).catch(console.error);
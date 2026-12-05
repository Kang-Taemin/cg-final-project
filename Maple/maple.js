"use strict";

var gl;
var program;
var vPositionLoc;
var vNormalLoc;
var modelViewMatrixLoc;
var projectionMatrixLoc;
var normalMatrixLoc;
var uColorLoc;
var lightPositionLoc;
var spotDirectionLoc;
var spotCutoffCosLoc;
var spotInnerCosLoc;
var lightIntensityLoc;

var cubeMesh;
var sphereMesh;

var LIGHT_POSITION = vec4(0.0, 6.0, 0.0, 1.0); // 월드 좌표
var LIGHT_DIRECTION = vec4(0.0, -1.0, 0.0, 0.0);
var SPOT_EDGE_DEGREES = 3.0;
var LIGHT_DEFAULT_INTENSITY = 1.0;
var SPOT_DEFAULT_CUTOFF = 25.0;

var lightIntensity = LIGHT_DEFAULT_INTENSITY;
var spotCutoff = SPOT_DEFAULT_CUTOFF;

// --- 공전 카메라 상태 및 범위 제한 상수 ---
var at = vec3(0.0, 2.0, 0.0); // 나무 중심 (줄기 상단~수관 중앙)
var up = vec3(0.0, 1.0, 0.0);

var CAM_DEFAULT_THETA  = 0.0;  // 정면 (+z)
var CAM_DEFAULT_PHI    = 8.0;  // 살짝 내려다보는 각도
var CAM_DEFAULT_RADIUS = 9.0;

var CAM_MIN_PHI    = -8.0;     // 바닥 아래 진입 방지
var CAM_MAX_PHI    = 75.0;     // lookAt 특이점(90°) 방지
var CAM_MIN_RADIUS = 3.0;      // 나무 관통 및 near 클리핑 방지
var CAM_MAX_RADIUS = 10.5;     // 앞쪽 조망 최대 거리

// 실내 벽·바닥 내부 안전 경계 (벽 안쪽면 ±5.6, 바닥 y=0에서 0.5 여유)
var ROOM_MIN_X = -5.1;
var ROOM_MAX_X =  5.1;
var ROOM_MIN_Z = -5.1;
var ROOM_MIN_Y =  0.5;

// 기둥 노드 배치와 렌더링, 카메라 제한에서 공유하는 기둥 정보
var PILLAR_SIZE   = [0.65, 6.0, 0.65]; // [너비, 높이, 깊이]
var PILLAR_MARGIN = 0.45;              // near 클리핑 거리(0.3)와 추가 여유
var PILLAR_BLEND_WIDTH = 0.70;         // 안전 경계 바깥에서 거리를 보간하는 폭
var PILLAR_CENTERS = [
  [-3.8, 3.0, -3.8],
  [ 3.8, 3.0, -3.8],
  [-3.8, 3.0,  2.8],
  [ 3.8, 3.0,  2.8]
];

var camTheta  = CAM_DEFAULT_THETA;
var camPhi    = CAM_DEFAULT_PHI;
var camRadius = CAM_DEFAULT_RADIUS;

// 마우스 드래그 상태
var isDragging = false;
var lastMouseX = 0;
var lastMouseY = 0;

// 카메라 UI 요소 참조
var camThetaSlider, camThetaVal;
var camPhiSlider, camPhiVal;
var camRadiusSlider, camRadiusVal;

// --- 계층 트리 상태 (12주차 createNode + traverse 구조) ---
var modelViewMatrix = mat4();
var stack = [];
var scene = [];

var sceneRootId     = 0;
var floorId         = 1;
var backWallId      = 2;
var leftWallId      = 3;
var rightWallId     = 4;
var pillar1Id       = 5;
var pillar2Id       = 6;
var pillar3Id       = 7;
var pillar4Id       = 8;
var trunkId         = 9;
var branch1Id       = 10;
var branch2Id       = 11;
var branch3Id       = 12;
var canopyTopId     = 13;
var canopy1aId      = 14;
var canopy1bId      = 15;
var canopy2aId      = 16;
var canopy2bId      = 17;
var canopy3aId      = 18;
var fallingLeavesId = 19;
var numNodes        = 20;

var TRUNK_DEFAULT_ANGLE = 0.0;
var BRANCH1_DEFAULT_ANGLE = 32.0;
var BRANCH2_DEFAULT_ANGLE = -30.0;
var trunkAngleY  = TRUNK_DEFAULT_ANGLE;
var branch1BaseZ = BRANCH1_DEFAULT_ANGLE;
var branch2BaseZ = BRANCH2_DEFAULT_ANGLE;

var TRUNK_HEIGHT   = 2.2;
var BRANCH1_LENGTH = 1.2;
var BRANCH2_LENGTH = 1.2;
var BRANCH3_LENGTH = 1.0;

// --- 낙엽과 가지가 공유하는 시뮬레이션 상태 ---
var WIND_DEFAULT_STRENGTH = 0.60;
var MAX_SIM_DT = 0.05; // 한 프레임에 진행할 수 있는 최대 시간(초)
var LEAF_ROOM_LIMIT = 5.6; // 실내 벽 안쪽 면까지의 거리
var LEAF_SEED = 2026;

var windStrength = WIND_DEFAULT_STRENGTH;
var isPlaying = true;
var simTime = 0.0;
var lastFrameTime = 0.0;
var leafRandomState = LEAF_SEED;
var leaves = [];

// --- 수학 / MV.js 헬퍼 ---
function clamp(v, minVal, maxVal) {
  return Math.max(minVal, Math.min(maxVal, v));
}

function wrapAngle180(deg) {
  while (deg > 180.0) deg -= 360.0;
  while (deg < -180.0) deg += 360.0;
  return deg;
}

function makeScale(sx, sy, sz) {
  if (typeof scalem === "function") return scalem(sx, sy, sz);
  var m = mat4();
  m[0][0] = sx; m[1][1] = sy; m[2][2] = sz;
  return m;
}

// --- 카메라 위치 계산 (구면 좌표 + 벽·바닥·기둥 자동 제한) ---
// 반직선이 AABB에 진입하는 양의 거리를 구한다. 진입점이 없으면 null을 반환한다.
function rayBoxHitDistance(origin, dir, boxMin, boxMax, padding) {
  padding = padding || 0.0;
  var tMin = 0.0;
  var tMax = Infinity;

  for (var i = 0; i < 3; i++) {
    var minFace = boxMin[i] - padding;
    var maxFace = boxMax[i] + padding;
    if (Math.abs(dir[i]) < 1e-6) {
      if (origin[i] < minFace || origin[i] > maxFace) return null;
      continue;
    }

    var t1 = (minFace - origin[i]) / dir[i];
    var t2 = (maxFace - origin[i]) / dir[i];
    tMin = Math.max(tMin, Math.min(t1, t2));
    tMax = Math.min(tMax, Math.max(t1, t2));
    if (tMin > tMax) return null;
  }

  return tMin > 0.0 ? tMin : null;
}

function pillarRadiusLimit(origin, dir, boxMin, boxMax, currentRadius) {
  var hit = rayBoxHitDistance(origin, dir, boxMin, boxMax);
  if (hit !== null) return hit;

  var lower = 0.0;
  var upper = PILLAR_BLEND_WIDTH;
  hit = rayBoxHitDistance(origin, dir, boxMin, boxMax, upper);
  if (hit === null || hit >= currentRadius) return currentRadius;

  // 광선에 닿는 최소 여유 폭을 찾아 기둥 경계에서 거리 제한이 연속되게 한다.
  for (var step = 0; step < 10; step++) {
    var padding = (lower + upper) * 0.5;
    var paddedHit = rayBoxHitDistance(origin, dir, boxMin, boxMax, padding);
    if (paddedHit === null) {
      lower = padding;
    } else {
      upper = padding;
      hit = paddedHit;
    }
  }

  var fraction = upper / PILLAR_BLEND_WIDTH;
  var blend = fraction * fraction * (3.0 - 2.0 * fraction);
  return hit + (currentRadius - hit) * blend;
}

function clampRadiusByPillars(origin, dir, currentRadius) {
  var hx = 0.5 * PILLAR_SIZE[0] + PILLAR_MARGIN;
  var hy = 0.5 * PILLAR_SIZE[1] + PILLAR_MARGIN;
  var hz = 0.5 * PILLAR_SIZE[2] + PILLAR_MARGIN;
  var hitRadius = currentRadius;

  for (var i = 0; i < PILLAR_CENTERS.length; i++) {
    var center = PILLAR_CENTERS[i];
    var boxMin = [center[0] - hx, center[1] - hy, center[2] - hz];
    var boxMax = [center[0] + hx, center[1] + hy, center[2] + hz];
    var radiusLimit = pillarRadiusLimit(origin, dir, boxMin, boxMax, currentRadius);
    hitRadius = Math.min(hitRadius, radiusLimit);
  }

  return { radius: hitRadius, blockedByPillar: hitRadius < currentRadius };
}

function computeCameraEye() {
  var thetaRad = radians(camTheta);
  var phiRad   = radians(camPhi);

  // at에서 카메라를 향하는 단위 방향 벡터
  var dx = Math.cos(phiRad) * Math.sin(thetaRad);
  var dy = Math.sin(phiRad);
  var dz = Math.cos(phiRad) * Math.cos(thetaRad);

  // 실내 벽과 바닥을 넘지 않도록 현재 방향의 유효 반지름 계산
  var effectiveRadius = camRadius;
  if (dx > 1e-6)  effectiveRadius = Math.min(effectiveRadius, (ROOM_MAX_X - at[0]) / dx);
  if (dx < -1e-6) effectiveRadius = Math.min(effectiveRadius, (ROOM_MIN_X - at[0]) / dx);
  if (dz < -1e-6) effectiveRadius = Math.min(effectiveRadius, (ROOM_MIN_Z - at[2]) / dz);
  if (dy < -1e-6) effectiveRadius = Math.min(effectiveRadius, (ROOM_MIN_Y - at[1]) / dy);

  var dir = [dx, dy, dz];
  var pillarCheck = clampRadiusByPillars(at, dir, effectiveRadius);
  effectiveRadius = Math.max(CAM_MIN_RADIUS, pillarCheck.radius);

  return {
    eye: vec3(
      at[0] + effectiveRadius * dx,
      at[1] + effectiveRadius * dy,
      at[2] + effectiveRadius * dz
    ),
    effectiveRadius: effectiveRadius,
    blockedByPillar: pillarCheck.blockedByPillar
  };
}

function syncCameraUI() {
  var cam = computeCameraEye();
  camThetaSlider.value  = Math.round(camTheta);
  camThetaVal.textContent = Math.round(camTheta) + "°";

  camPhiSlider.value    = Math.round(camPhi);
  camPhiVal.textContent = Math.round(camPhi) + "°";

  camRadiusSlider.value = camRadius.toFixed(1);
  if (cam.effectiveRadius < camRadius - 0.05) {
    var limitLabel = cam.blockedByPillar ? "기둥 제한 " : "벽·바닥 제한 ";
    camRadiusVal.textContent = camRadius.toFixed(1) + " (" + limitLabel + cam.effectiveRadius.toFixed(1) + ")";
  } else {
    camRadiusVal.textContent = camRadius.toFixed(1);
  }
}

// --- 1. 단위 도형 생성 ---
function faceNormal(a, b, c) {
  var ab = subtract(b, a);
  var ac = subtract(c, a);
  return vec4(normalize(cross(ab, ac)), 0.0);
}

function createUnitCube() {
  var v = [
    vec4(-0.5, -0.5,  0.5, 1.0), vec4(-0.5,  0.5,  0.5, 1.0),
    vec4( 0.5,  0.5,  0.5, 1.0), vec4( 0.5, -0.5,  0.5, 1.0),
    vec4(-0.5, -0.5, -0.5, 1.0), vec4(-0.5,  0.5, -0.5, 1.0),
    vec4( 0.5,  0.5, -0.5, 1.0), vec4( 0.5, -0.5, -0.5, 1.0)
  ];
  var positions = [];
  var normals = [];

  function quad(a, b, c, d) {
    var normal = faceNormal(v[a], v[b], v[c]);
    positions.push(v[a], v[b], v[c], v[a], v[c], v[d]);
    normals.push(normal, normal, normal, normal, normal, normal);
  }
  quad(1, 0, 3, 2);
  quad(2, 3, 7, 6);
  quad(3, 0, 4, 7);
  quad(6, 5, 1, 2);
  quad(4, 5, 6, 7);
  quad(5, 4, 0, 1);

  return uploadMesh(positions, normals);
}

function createLowPolySphere(subdivisions) {
  var positions = [];
  var normals = [];

  function divideTriangle(a, b, c, count) {
    if (count === 0) {
      // 수관의 저폴리곤 면이 드러나도록 삼각형마다 법선을 공유한다.
      var normal = faceNormal(a, b, c);
      positions.push(a, b, c);
      normals.push(normal, normal, normal);
    } else {
      var ab = normalize(mix(a, b, 0.5), true);
      var ac = normalize(mix(a, c, 0.5), true);
      var bc = normalize(mix(b, c, 0.5), true);
      divideTriangle(a, ab, ac, count - 1);
      divideTriangle(ab, b, bc, count - 1);
      divideTriangle(bc, c, ac, count - 1);
      divideTriangle(ab, bc, ac, count - 1);
    }
  }

  var va = vec4(0.0, 0.0, -1.0, 1.0);
  var vb = vec4(0.0, 0.942809, 0.333333, 1.0);
  var vc = vec4(-0.816497, -0.471405, 0.333333, 1.0);
  var vd = vec4(0.816497, -0.471405, 0.333333, 1.0);

  divideTriangle(va, vc, vb, subdivisions);
  divideTriangle(vd, vb, vc, subdivisions);
  divideTriangle(va, vb, vd, subdivisions);
  divideTriangle(va, vd, vc, subdivisions);

  return uploadMesh(positions, normals);
}

function uploadMesh(positions, normals) {
  var positionBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, flatten(positions), gl.STATIC_DRAW);

  var normalBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, flatten(normals), gl.STATIC_DRAW);

  return { positionBuffer: positionBuffer, normalBuffer: normalBuffer, count: positions.length };
}

// --- 2. 부품 그리기 ---
function drawPart(mesh, instanceMatrix, color) {
  var mv = mult(modelViewMatrix, instanceMatrix);

  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.positionBuffer);
  gl.vertexAttribPointer(vPositionLoc, 4, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(vPositionLoc);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normalBuffer);
  gl.vertexAttribPointer(vNormalLoc, 4, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(vNormalLoc);

  gl.uniformMatrix4fv(modelViewMatrixLoc, false, flatten(mv));
  gl.uniformMatrix3fv(normalMatrixLoc, false, flatten(normalMatrix(mv, true)));
  gl.uniform4fv(uColorLoc, flatten(color));

  gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
}

function renderEmpty() {}

function renderFloor() {
  drawPart(cubeMesh, makeScale(12.0, 0.2, 12.0), vec4(0.22, 0.23, 0.26, 1.0));
}
function renderBackWall() {
  drawPart(cubeMesh, makeScale(12.0, 6.2, 0.4), vec4(0.14, 0.14, 0.17, 1.0));
}
function renderSideWall() {
  drawPart(cubeMesh, makeScale(0.4, 6.2, 12.0), vec4(0.16, 0.16, 0.19, 1.0));
}
function renderPillar() {
  drawPart(cubeMesh, makeScale(PILLAR_SIZE[0], PILLAR_SIZE[1], PILLAR_SIZE[2]), vec4(0.28, 0.28, 0.32, 1.0));
}

function renderTrunk() {
  var inst = mult(translate(0.0, 0.5 * TRUNK_HEIGHT, 0.0), makeScale(0.45, TRUNK_HEIGHT, 0.45));
  drawPart(cubeMesh, inst, vec4(0.36, 0.22, 0.14, 1.0));
}
function renderBranch1() {
  var inst = mult(translate(0.0, 0.5 * BRANCH1_LENGTH, 0.0), makeScale(0.20, BRANCH1_LENGTH, 0.20));
  drawPart(cubeMesh, inst, vec4(0.32, 0.19, 0.12, 1.0));
}
function renderBranch2() {
  var inst = mult(translate(0.0, 0.5 * BRANCH2_LENGTH, 0.0), makeScale(0.20, BRANCH2_LENGTH, 0.20));
  drawPart(cubeMesh, inst, vec4(0.32, 0.19, 0.12, 1.0));
}
function renderBranch3() {
  var inst = mult(translate(0.0, 0.5 * BRANCH3_LENGTH, 0.0), makeScale(0.18, BRANCH3_LENGTH, 0.18));
  drawPart(cubeMesh, inst, vec4(0.32, 0.19, 0.12, 1.0));
}

function renderCanopyTop() { drawPart(sphereMesh, makeScale(1.30, 0.98, 1.20), vec4(0.78, 0.18, 0.12, 1.0)); }
function renderCanopy1a()  { drawPart(sphereMesh, makeScale(0.95, 0.80, 0.90), vec4(0.86, 0.30, 0.12, 1.0)); }
function renderCanopy1b()  { drawPart(sphereMesh, makeScale(0.70, 0.62, 0.70), vec4(0.70, 0.15, 0.10, 1.0)); }
function renderCanopy2a()  { drawPart(sphereMesh, makeScale(1.00, 0.82, 0.95), vec4(0.72, 0.14, 0.11, 1.0)); }
function renderCanopy2b()  { drawPart(sphereMesh, makeScale(0.75, 0.65, 0.75), vec4(0.88, 0.34, 0.13, 1.0)); }
function renderCanopy3a()  { drawPart(sphereMesh, makeScale(0.85, 0.72, 0.85), vec4(0.90, 0.40, 0.14, 1.0)); }

// 낙엽 (SceneRoot 직속)
function leafRandom() {
  leafRandomState = (Math.imul(1664525, leafRandomState) + 1013904223) >>> 0;
  return leafRandomState / 4294967296;
}

function respawnLeaf(leaf) {
  // 수관 둘레 중 기본 집중광 원뿔 안에 있는 영역에서 시작한다.
  var azimuth = 2.0 * Math.PI * leafRandom();
  var radius = 0.60 + 0.35 * leafRandom();
  leaf.x = radius * Math.cos(azimuth);
  leaf.y = 2.55 + 0.85 * leafRandom();
  leaf.z = radius * Math.sin(azimuth);
}

function initLeaves() {
  var palette = [
    vec4(0.88, 0.24, 0.10, 1.0),
    vec4(0.94, 0.42, 0.12, 1.0),
    vec4(0.76, 0.14, 0.09, 1.0)
  ];
  leafRandomState = LEAF_SEED;
  leaves = [];
  var leafCount = 14;
  for (var i = 0; i < leafCount; i++) {
    var axisY = 2.0 * leafRandom() - 1.0;
    var azimuth = 2.0 * Math.PI * leafRandom();
    var axisRadius = Math.sqrt(1.0 - axisY * axisY);
    var leaf = {
      fallSpeed: 0.50 + 0.55 * leafRandom(),
      windResponse: 0.72 + 0.68 * leafRandom(),
      spinSpeed: 85.0 + 125.0 * leafRandom(),
      spinAxis: vec3(axisRadius * Math.cos(azimuth), axisY, axisRadius * Math.sin(azimuth)),
      initialAngle: 360.0 * leafRandom(),
      phase: 2.0 * Math.PI * leafRandom(),
      flutterAmplitude: 12.0 + 23.0 * leafRandom(),
      flutterPeriod: 0.55 + 0.60 * leafRandom(),
      size: 0.11 + 0.10 * leafRandom(),
      color: palette[i % palette.length]
    };
    respawnLeaf(leaf);
    // 첫 배치만 높이를 나눠 일부 잎은 이미 떨어지고 있는 상태에서 시작한다.
    var heightFraction = (i + leafRandom()) / leafCount;
    leaf.y = 0.16 + (leaf.y - 0.16) * heightFraction;
    leaves.push(leaf);
  }
}

function leafFlutter(leaf, time) {
  return Math.sin(2.0 * Math.PI * time / leaf.flutterPeriod + leaf.phase);
}

function updateLeaves(dt) {
  var previousSimTime = simTime - dt;
  for (var i = 0; i < leaves.length; i++) {
    var lf = leaves[i];
    var gust = 1.0 + 0.24 * Math.sin(simTime * 2.3 + lf.phase);
    var vx = lf.windResponse * windStrength * gust;
    var flutterShift = 0.035 * (leafFlutter(lf, simTime) - leafFlutter(lf, previousSimTime));
    lf.x += vx * dt + flutterShift;
    lf.y -= lf.fallSpeed * dt;

    // 회전하는 잎이 바닥이나 벽을 파고들기 전에 재생성한다.
    var radius = 0.63 * lf.size;
    var roomLimit = LEAF_ROOM_LIMIT - radius;
    if (lf.y < radius || Math.abs(lf.x) > roomLimit || Math.abs(lf.z) > roomLimit) {
      respawnLeaf(lf);
    }
  }
}

function renderFallingLeaves() {
  for (var i = 0; i < leaves.length; i++) {
    var lf = leaves[i];
    var m = translate(lf.x, lf.y, lf.z);
    // rotate()는 축을 제자리에서 정규화하므로 저장된 축을 복사한다.
    m = mult(m, rotate(lf.initialAngle + lf.spinSpeed * simTime, lf.spinAxis.slice()));
    m = mult(m, rotate(lf.flutterAmplitude * leafFlutter(lf, simTime), [1, 0, 0]));
    m = mult(m, makeScale(lf.size, 0.14 * lf.size, 0.72 * lf.size));
    drawPart(cubeMesh, m, lf.color);
  }
}

// --- 3. 계층 트리 노드 생성 및 전위 순회 ---
function createNode(transform, renderFn, sibling, child) {
  return { transform: transform, render: renderFn, sibling: sibling, child: child };
}

function initNodes(id) {
  var m = mat4();
  var windPhase = simTime * 1.8;

  switch (id) {
    case sceneRootId:
      scene[id] = createNode(mat4(), renderEmpty, null, floorId);
      break;
    case floorId:
      scene[id] = createNode(translate(0.0, -0.1, 0.0), renderFloor, backWallId, null);
      break;
    case backWallId:
      scene[id] = createNode(translate(0.0, 3.0, -5.8), renderBackWall, leftWallId, null);
      break;
    case leftWallId:
      scene[id] = createNode(translate(-5.8, 3.0, 0.0), renderSideWall, rightWallId, null);
      break;
    case rightWallId:
      scene[id] = createNode(translate(5.8, 3.0, 0.0), renderSideWall, pillar1Id, null);
      break;
    case pillar1Id:
      scene[id] = createNode(translate(PILLAR_CENTERS[0]), renderPillar, pillar2Id, null);
      break;
    case pillar2Id:
      scene[id] = createNode(translate(PILLAR_CENTERS[1]), renderPillar, pillar3Id, null);
      break;
    case pillar3Id:
      scene[id] = createNode(translate(PILLAR_CENTERS[2]), renderPillar, pillar4Id, null);
      break;
    case pillar4Id:
      scene[id] = createNode(translate(PILLAR_CENTERS[3]), renderPillar, trunkId, null);
      break;
    case trunkId:
      m = mult(translate(0.0, 0.0, 0.0), rotate(trunkAngleY, [0, 1, 0]));
      scene[id] = createNode(m, renderTrunk, fallingLeavesId, branch1Id);
      break;
    case branch1Id:
      var sway1 = 5.0 * windStrength * Math.sin(windPhase);
      m = mult(translate(0.0, 1.9, 0.0), rotate(branch1BaseZ + sway1, [0, 0, 1]));
      scene[id] = createNode(m, renderBranch1, branch2Id, canopy1aId);
      break;
    case branch2Id:
      var sway2 = 4.5 * windStrength * Math.sin(windPhase + 1.3);
      m = mult(translate(0.0, 1.85, 0.0), rotate(branch2BaseZ + sway2, [0, 0, 1]));
      scene[id] = createNode(m, renderBranch2, branch3Id, canopy2aId);
      break;
    case branch3Id:
      var sway3 = 4.0 * windStrength * Math.sin(windPhase + 2.4);
      m = mult(translate(0.0, 1.75, 0.0), rotate(30.0 + sway3, [1, 0, 0]));
      scene[id] = createNode(m, renderBranch3, canopyTopId, canopy3aId);
      break;
    case canopyTopId:
      scene[id] = createNode(translate(0.0, 2.95, -0.1), renderCanopyTop, null, null);
      break;
    case canopy1aId:
      m = mult(translate(0.0, BRANCH1_LENGTH, 0.0), rotate(15.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy1a, canopy1bId, null);
      break;
    case canopy1bId:
      m = mult(translate(-0.35, 0.95, 0.35), rotate(-20.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy1b, null, null);
      break;
    case canopy2aId:
      m = mult(translate(0.0, BRANCH2_LENGTH, 0.0), rotate(-10.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy2a, canopy2bId, null);
      break;
    case canopy2bId:
      m = mult(translate(0.30, 0.90, -0.35), rotate(25.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy2b, null, null);
      break;
    case canopy3aId:
      m = mult(translate(0.0, BRANCH3_LENGTH, 0.0), rotate(10.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy3a, null, null);
      break;
    case fallingLeavesId:
      scene[id] = createNode(mat4(), renderFallingLeaves, null, null);
      break;
  }
}

function updateBranches() {
  initNodes(branch1Id);
  initNodes(branch2Id);
  initNodes(branch3Id);
}

function traverse(id) {
  if (id === null) return;
  stack.push(modelViewMatrix);
  modelViewMatrix = mult(modelViewMatrix, scene[id].transform);
  scene[id].render();
  if (scene[id].child !== null) traverse(scene[id].child);
  modelViewMatrix = stack.pop();
  if (scene[id].sibling !== null) traverse(scene[id].sibling);
}

// --- 4. 입력 이벤트 연결 (슬라이더 + 마우스 드래그/휠) ---
function setupControls(canvas) {
  camThetaSlider  = document.getElementById("cam-theta-slider");
  camThetaVal     = document.getElementById("cam-theta-val");
  camPhiSlider    = document.getElementById("cam-phi-slider");
  camPhiVal       = document.getElementById("cam-phi-val");
  camRadiusSlider = document.getElementById("cam-radius-slider");
  camRadiusVal    = document.getElementById("cam-radius-val");

  camThetaSlider.oninput = function(e) {
    camTheta = wrapAngle180(parseFloat(e.target.value));
    syncCameraUI();
  };
  camPhiSlider.oninput = function(e) {
    camPhi = clamp(parseFloat(e.target.value), CAM_MIN_PHI, CAM_MAX_PHI);
    syncCameraUI();
  };
  camRadiusSlider.oninput = function(e) {
    camRadius = clamp(parseFloat(e.target.value), CAM_MIN_RADIUS, CAM_MAX_RADIUS);
    syncCameraUI();
  };

  function resetCamera() {
    camTheta  = CAM_DEFAULT_THETA;
    camPhi    = CAM_DEFAULT_PHI;
    camRadius = CAM_DEFAULT_RADIUS;
    isDragging = false;
    syncCameraUI();
  }
  document.getElementById("cam-reset-btn").onclick = resetCamera;

  // 마우스 드래그로 공전
  canvas.addEventListener("mousedown", function(e) {
    isDragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  });
  window.addEventListener("mouseup", function() {
    isDragging = false;
  });
  window.addEventListener("mousemove", function(e) {
    if (!isDragging) return;
    var dx = e.clientX - lastMouseX;
    var dy = e.clientY - lastMouseY;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;

    camTheta = wrapAngle180(camTheta - dx * 0.4);
    camPhi   = clamp(camPhi + dy * 0.3, CAM_MIN_PHI, CAM_MAX_PHI);
    syncCameraUI();
  });

  // 마우스 휠로 거리 조절
  canvas.addEventListener("wheel", function(e) {
    e.preventDefault();
    camRadius = clamp(camRadius + e.deltaY * 0.005, CAM_MIN_RADIUS, CAM_MAX_RADIUS);
    syncCameraUI();
  }, { passive: false });

  var lightIntensitySlider = document.getElementById("light-intensity-slider");
  var lightIntensityVal    = document.getElementById("light-intensity-val");
  var spotCutoffSlider     = document.getElementById("spot-cutoff-slider");
  var spotCutoffVal        = document.getElementById("spot-cutoff-val");

  function syncLightingUI() {
    var intensityPercent = Math.round(lightIntensity * 100);
    lightIntensitySlider.value = intensityPercent;
    lightIntensityVal.textContent = intensityPercent + "%";
    spotCutoffSlider.value = spotCutoff;
    spotCutoffVal.textContent = spotCutoff + "°";
  }

  lightIntensitySlider.oninput = function(e) {
    lightIntensity = Number(e.target.value) / 100;
    syncLightingUI();
  };
  spotCutoffSlider.oninput = function(e) {
    spotCutoff = Number(e.target.value);
    syncLightingUI();
  };

  var windStrengthSlider = document.getElementById("wind-strength-slider");
  var windStrengthVal    = document.getElementById("wind-strength-val");
  var playbackButton     = document.getElementById("playback-btn");

  function syncWindUI() {
    windStrengthSlider.value = windStrength;
    windStrengthVal.textContent = windStrength.toFixed(2);
  }

  windStrengthSlider.oninput = function(e) {
    windStrength = Number(e.target.value);
    syncWindUI();
  };

  function setPlaying(playing) {
    isPlaying = playing;
    lastFrameTime = performance.now();
    playbackButton.textContent = isPlaying ? "일시정지" : "재생";
  }
  playbackButton.onclick = function() {
    setPlaying(!isPlaying);
  };

  // 기존 나무 관절 UI
  var trunkSlider   = document.getElementById("trunk-slider");
  var trunkVal      = document.getElementById("trunk-val");
  var branch1Slider = document.getElementById("branch1-slider");
  var branch1Val    = document.getElementById("branch1-val");
  var branch2Slider = document.getElementById("branch2-slider");
  var branch2Val    = document.getElementById("branch2-val");

  function syncTreeUI() {
    trunkSlider.value = trunkAngleY;
    trunkVal.textContent = trunkAngleY + "°";
    branch1Slider.value = branch1BaseZ;
    branch1Val.textContent = branch1BaseZ + "°";
    branch2Slider.value = branch2BaseZ;
    branch2Val.textContent = branch2BaseZ + "°";
  }

  trunkSlider.oninput = function(e) {
    trunkAngleY = parseFloat(e.target.value);
    syncTreeUI();
    initNodes(trunkId);
  };
  branch1Slider.oninput = function(e) {
    branch1BaseZ = parseFloat(e.target.value);
    syncTreeUI();
    initNodes(branch1Id);
  };
  branch2Slider.oninput = function(e) {
    branch2BaseZ = parseFloat(e.target.value);
    syncTreeUI();
    initNodes(branch2Id);
  };

  function resetScene() {
    resetCamera();
    lightIntensity = LIGHT_DEFAULT_INTENSITY;
    spotCutoff = SPOT_DEFAULT_CUTOFF;
    windStrength = WIND_DEFAULT_STRENGTH;
    trunkAngleY = TRUNK_DEFAULT_ANGLE;
    branch1BaseZ = BRANCH1_DEFAULT_ANGLE;
    branch2BaseZ = BRANCH2_DEFAULT_ANGLE;
    simTime = 0.0;
    initLeaves();
    initNodes(trunkId);
    updateBranches();
    syncLightingUI();
    syncWindUI();
    syncTreeUI();
    setPlaying(true);
  }
  document.getElementById("scene-reset-btn").onclick = resetScene;
  resetScene();
}

// --- 5. 초기화 및 렌더링 루프 ---
window.onload = function init() {
  var canvas = document.getElementById("gl-canvas");
  gl = WebGLUtils.setupWebGL(canvas);
  if (!gl) { alert("WebGL을 사용할 수 없습니다."); return; }

  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0.08, 0.08, 0.10, 1.0);
  gl.enable(gl.DEPTH_TEST);

  program = initShaders(gl, "vertex-shader", "fragment-shader");
  gl.useProgram(program);

  vPositionLoc         = gl.getAttribLocation(program, "vPosition");
  vNormalLoc           = gl.getAttribLocation(program, "vNormal");
  modelViewMatrixLoc   = gl.getUniformLocation(program, "modelViewMatrix");
  projectionMatrixLoc = gl.getUniformLocation(program, "projectionMatrix");
  normalMatrixLoc      = gl.getUniformLocation(program, "normalMatrix");
  uColorLoc            = gl.getUniformLocation(program, "uColor");
  lightPositionLoc     = gl.getUniformLocation(program, "uLightPosition");
  spotDirectionLoc     = gl.getUniformLocation(program, "uSpotDirection");
  spotCutoffCosLoc     = gl.getUniformLocation(program, "uSpotCutoffCos");
  spotInnerCosLoc      = gl.getUniformLocation(program, "uSpotInnerCos");
  lightIntensityLoc    = gl.getUniformLocation(program, "uLightIntensity");

  cubeMesh   = createUnitCube();
  sphereMesh = createLowPolySphere(2);

  for (var i = 0; i < numNodes; i++) {
    initNodes(i);
  }
  var aspect = canvas.width / canvas.height;
  var projectionMatrix = perspective(45.0, aspect, 0.3, 50.0);
  gl.uniformMatrix4fv(projectionMatrixLoc, false, flatten(projectionMatrix));

  setupControls(canvas);
  render();
};

function render() {
  var now = performance.now();
  var dt = Math.min((now - lastFrameTime) / 1000.0, MAX_SIM_DT);
  lastFrameTime = now;
  if (isPlaying && dt > 0.0) {
    simTime += dt;
    updateLeaves(dt);
    updateBranches();
  }

  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  var cam = computeCameraEye();
  var viewMatrix = lookAt(cam.eye, at, up);
  // 월드에 고정된 광원 위치와 방향을 눈 좌표로 변환한다.
  gl.uniform4fv(lightPositionLoc, flatten(mult(viewMatrix, LIGHT_POSITION)));
  gl.uniform4fv(spotDirectionLoc, flatten(mult(viewMatrix, LIGHT_DIRECTION)));
  gl.uniform1f(spotCutoffCosLoc, Math.cos(radians(spotCutoff)));
  gl.uniform1f(spotInnerCosLoc, Math.cos(radians(spotCutoff - SPOT_EDGE_DEGREES)));
  gl.uniform1f(lightIntensityLoc, lightIntensity);

  // 공전 카메라 View 행렬 V에서 시작해 루트부터 전위 순회
  stack = [];
  modelViewMatrix = viewMatrix;
  traverse(sceneRootId);

  requestAnimFrame(render);
}

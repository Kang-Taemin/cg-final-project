"use strict";

var gl;
var program;
var vPositionLoc;
var modelViewMatrixLoc;
var projectionMatrixLoc;
var uColorLoc;

var cubeMesh;
var sphereMesh;

// 1단계 고정 카메라
var eye = vec3(0.0, 3.2, 9.5);
var at  = vec3(0.0, 2.0, 0.0);
var up  = vec3(0.0, 1.0, 0.0);

// --- 계층 트리 상태 (12주차 W12-10 구조) ---
var modelViewMatrix = mat4();
var stack = [];
var scene = [];

// 노드 ID 정의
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
var branch1Id       = 10; // 좌 가지
var branch2Id       = 11; // 우 가지
var branch3Id       = 12; // 앞 가지
var canopyTopId     = 13; // 줄기 상단 수관
var canopy1aId      = 14; // 좌 가지 끝 수관
var canopy1bId      = 15; // 좌 가지 보조 수관
var canopy2aId      = 16; // 우 가지 끝 수관
var canopy2bId      = 17; // 우 가지 보조 수관
var canopy3aId      = 18; // 앞 가지 끝 수관
var fallingLeavesId = 19; // SceneRoot 직속 낙엽
var numNodes        = 20;

// 관절 각도(degree) 및 바람 상태
var trunkAngleY   = 0.0;
var branch1BaseZ  = 32.0;
var windEnabled   = true;
var windTime      = 0.0;

// 줄기·가지 치수 상수 (피벗 보정 T_y(h/2)와 자식 오프셋에 공유)
var TRUNK_HEIGHT   = 2.2;
var BRANCH1_LENGTH = 1.2;
var BRANCH2_LENGTH = 1.2;
var BRANCH3_LENGTH = 1.0;

// 떨어지는 낙엽 데이터 (월드 좌표계 기준)
var leaves = [];

// --- MV.js 호환 헬퍼 ---
function makeScale(sx, sy, sz) {
  if (typeof scalem === "function") return scalem(sx, sy, sz);
  var m = mat4();
  m[0][0] = sx; m[1][1] = sy; m[2][2] = sz;
  return m;
}

// --- 1. 단위 도형 생성 ---
function createUnitCube() {
  var v = [
    vec4(-0.5, -0.5,  0.5, 1.0), vec4(-0.5,  0.5,  0.5, 1.0),
    vec4( 0.5,  0.5,  0.5, 1.0), vec4( 0.5, -0.5,  0.5, 1.0),
    vec4(-0.5, -0.5, -0.5, 1.0), vec4(-0.5,  0.5, -0.5, 1.0),
    vec4( 0.5,  0.5, -0.5, 1.0), vec4( 0.5, -0.5, -0.5, 1.0)
  ];
  var positions = [];

  function quad(a, b, c, d) {
    positions.push(v[a], v[b], v[c], v[a], v[c], v[d]);
  }
  quad(1, 0, 3, 2); // 앞
  quad(2, 3, 7, 6); // 우
  quad(3, 0, 4, 7); // 아래
  quad(6, 5, 1, 2); // 위
  quad(4, 5, 6, 7); // 뒤
  quad(5, 4, 0, 1); // 좌

  return uploadMesh(positions);
}

function createLowPolySphere(subdivisions) {
  var positions = [];

  function divideTriangle(a, b, c, count) {
    if (count === 0) {
      positions.push(a, b, c);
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

  divideTriangle(va, vb, vc, subdivisions);
  divideTriangle(vd, vc, vb, subdivisions);
  divideTriangle(va, vd, vb, subdivisions);
  divideTriangle(va, vc, vd, subdivisions);

  return uploadMesh(positions);
}

function uploadMesh(positions) {
  var buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, flatten(positions), gl.STATIC_DRAW);
  return { buffer: buffer, count: positions.length };
}

// --- 2. 부품 그리기 공통 함수 (전역 modelViewMatrix를 덮어쓰지 않음) ---
function drawPart(mesh, instanceMatrix, color) {
  var mv = mult(modelViewMatrix, instanceMatrix);

  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
  gl.vertexAttribPointer(vPositionLoc, 4, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(vPositionLoc);

  gl.uniformMatrix4fv(modelViewMatrixLoc, false, flatten(mv));
  gl.uniform4fv(uColorLoc, flatten(color));

  gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
}

// 빈 그리기 함수 (SceneRoot용)
function renderEmpty() {}

// 배경 구조물 render 함수들 (크기 S는 여기서만 곱함)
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
  drawPart(cubeMesh, makeScale(0.65, 6.0, 0.65), vec4(0.28, 0.28, 0.32, 1.0));
}

// 나무 부품 render 함수들 (밑면 피벗 T_y(h/2) + 비균등 크기 S)
function renderTrunk() {
  var inst = mult(
    translate(0.0, 0.5 * TRUNK_HEIGHT, 0.0),
    makeScale(0.45, TRUNK_HEIGHT, 0.45)
  );
  drawPart(cubeMesh, inst, vec4(0.36, 0.22, 0.14, 1.0));
}

function renderBranch1() {
  var inst = mult(
    translate(0.0, 0.5 * BRANCH1_LENGTH, 0.0),
    makeScale(0.20, BRANCH1_LENGTH, 0.20)
  );
  drawPart(cubeMesh, inst, vec4(0.32, 0.19, 0.12, 1.0));
}

function renderBranch2() {
  var inst = mult(
    translate(0.0, 0.5 * BRANCH2_LENGTH, 0.0),
    makeScale(0.20, BRANCH2_LENGTH, 0.20)
  );
  drawPart(cubeMesh, inst, vec4(0.32, 0.19, 0.12, 1.0));
}

function renderBranch3() {
  var inst = mult(
    translate(0.0, 0.5 * BRANCH3_LENGTH, 0.0),
    makeScale(0.18, BRANCH3_LENGTH, 0.18)
  );
  drawPart(cubeMesh, inst, vec4(0.32, 0.19, 0.12, 1.0));
}

// 수관 render 함수들 (구 중심이 원점이므로 S만 곱함)
function renderCanopyTop() {
  drawPart(sphereMesh, makeScale(1.30, 0.98, 1.20), vec4(0.78, 0.18, 0.12, 1.0));
}
function renderCanopy1a() {
  drawPart(sphereMesh, makeScale(0.95, 0.80, 0.90), vec4(0.86, 0.30, 0.12, 1.0));
}
function renderCanopy1b() {
  drawPart(sphereMesh, makeScale(0.70, 0.62, 0.70), vec4(0.70, 0.15, 0.10, 1.0));
}
function renderCanopy2a() {
  drawPart(sphereMesh, makeScale(1.00, 0.82, 0.95), vec4(0.72, 0.14, 0.11, 1.0));
}
function renderCanopy2b() {
  drawPart(sphereMesh, makeScale(0.75, 0.65, 0.75), vec4(0.88, 0.34, 0.13, 1.0));
}
function renderCanopy3a() {
  drawPart(sphereMesh, makeScale(0.85, 0.72, 0.85), vec4(0.90, 0.40, 0.14, 1.0));
}

// 낙엽 초기화·갱신·그리기 (SceneRoot 직속이므로 가지 회전의 영향을 받지 않음)
function initLeaves() {
  var palette = [
    vec4(0.88, 0.24, 0.10, 1.0),
    vec4(0.94, 0.42, 0.12, 1.0),
    vec4(0.76, 0.14, 0.09, 1.0)
  ];
  leaves = [];
  for (var i = 0; i < 14; i++) {
    leaves.push({
      x: (Math.random() - 0.5) * 3.0,
      y: 0.4 + Math.random() * 3.0,
      z: (Math.random() - 0.5) * 2.4,
      vy: 0.008 + Math.random() * 0.008,
      phase: Math.random() * Math.PI * 2.0,
      rotY: Math.random() * 360.0,
      color: palette[i % palette.length]
    });
  }
}

function updateLeaves() {
  for (var i = 0; i < leaves.length; i++) {
    var lf = leaves[i];
    lf.y -= lf.vy;
    lf.x += Math.sin(windTime * 1.4 + lf.phase) * 0.004;
    lf.rotY += 1.2;
    if (lf.y < 0.03) {
      // 수관 아래 부근 월드 좌표에서 다시 생성
      lf.x = (Math.random() - 0.5) * 2.6;
      lf.y = 2.6 + Math.random() * 0.9;
      lf.z = (Math.random() - 0.5) * 2.2;
    }
  }
}

function renderFallingLeaves() {
  for (var i = 0; i < leaves.length; i++) {
    var lf = leaves[i];
    var m = translate(lf.x, lf.y, lf.z);
    m = mult(m, rotate(lf.rotY, [0, 1, 0]));
    m = mult(m, rotate(25.0 * Math.sin(windTime * 2.0 + lf.phase), [0, 0, 1]));
    m = mult(m, makeScale(0.14, 0.02, 0.10));
    drawPart(cubeMesh, m, lf.color);
  }
}

// --- 3. 12주차 트리 노드 생성 및 초기화 (Left-child Right-sibling) ---
function createNode(transform, renderFn, sibling, child) {
  return {
    transform: transform,
    render: renderFn,
    sibling: sibling,
    child: child
  };
}

function initNodes(id) {
  var m = mat4();
  var sway1 = windEnabled ? 5.0 * Math.sin(windTime) : 0.0;
  var sway2 = windEnabled ? 4.5 * Math.sin(windTime + 1.3) : 0.0;
  var sway3 = windEnabled ? 4.0 * Math.sin(windTime + 2.4) : 0.0;

  switch (id) {
    case sceneRootId:
      scene[id] = createNode(mat4(), renderEmpty, null, floorId);
      break;

    // 배경 구조물 (SceneRoot의 직속 자식들)
    case floorId:
      m = translate(0.0, -0.1, 0.0);
      scene[id] = createNode(m, renderFloor, backWallId, null);
      break;
    case backWallId:
      m = translate(0.0, 3.0, -5.8);
      scene[id] = createNode(m, renderBackWall, leftWallId, null);
      break;
    case leftWallId:
      m = translate(-5.8, 3.0, 0.0);
      scene[id] = createNode(m, renderSideWall, rightWallId, null);
      break;
    case rightWallId:
      m = translate(5.8, 3.0, 0.0);
      scene[id] = createNode(m, renderSideWall, pillar1Id, null);
      break;
    case pillar1Id:
      m = translate(-3.8, 3.0, -3.8);
      scene[id] = createNode(m, renderPillar, pillar2Id, null);
      break;
    case pillar2Id:
      m = translate(3.8, 3.0, -3.8);
      scene[id] = createNode(m, renderPillar, pillar3Id, null);
      break;
    case pillar3Id:
      m = translate(-3.8, 3.0, 2.8);
      scene[id] = createNode(m, renderPillar, pillar4Id, null);
      break;
    case pillar4Id:
      m = translate(3.8, 3.0, 2.8);
      scene[id] = createNode(m, renderPillar, trunkId, null);
      break;

    // 나무 줄기: T(0,0,0) * R_y(trunkAngleY)
    case trunkId:
      m = mult(translate(0.0, 0.0, 0.0), rotate(trunkAngleY, [0, 1, 0]));
      scene[id] = createNode(m, renderTrunk, fallingLeavesId, branch1Id);
      break;

    // 가지 1 (좌): T(0, 1.9, 0) * R_z(32 + sway)
    case branch1Id:
      m = translate(0.0, 1.9, 0.0);
      m = mult(m, rotate(branch1BaseZ + sway1, [0, 0, 1]));
      scene[id] = createNode(m, renderBranch1, branch2Id, canopy1aId);
      break;

    // 가지 2 (우): T(0, 1.85, 0) * R_z(-30 + sway)
    case branch2Id:
      m = translate(0.0, 1.85, 0.0);
      m = mult(m, rotate(-30.0 + sway2, [0, 0, 1]));
      scene[id] = createNode(m, renderBranch2, branch3Id, canopy2aId);
      break;

    // 가지 3 (앞): T(0, 1.75, 0) * R_x(30 + sway)
    case branch3Id:
      m = translate(0.0, 1.75, 0.0);
      m = mult(m, rotate(30.0 + sway3, [1, 0, 0]));
      scene[id] = createNode(m, renderBranch3, canopyTopId, canopy3aId);
      break;

    // 줄기 상단 중앙 수관 (Trunk의 자식)
    case canopyTopId:
      m = translate(0.0, 2.95, -0.1);
      scene[id] = createNode(m, renderCanopyTop, null, null);
      break;

    // 좌 가지의 자식 수관들: T(0, 1.2, 0) * R_y(15)
    case canopy1aId:
      m = translate(0.0, BRANCH1_LENGTH, 0.0);
      m = mult(m, rotate(15.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy1a, canopy1bId, null);
      break;
    case canopy1bId:
      m = translate(-0.35, 0.95, 0.35);
      m = mult(m, rotate(-20.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy1b, null, null);
      break;

    // 우 가지의 자식 수관들
    case canopy2aId:
      m = translate(0.0, BRANCH2_LENGTH, 0.0);
      m = mult(m, rotate(-10.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy2a, canopy2bId, null);
      break;
    case canopy2bId:
      m = translate(0.30, 0.90, -0.35);
      m = mult(m, rotate(25.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy2b, null, null);
      break;

    // 앞 가지의 자식 수관
    case canopy3aId:
      m = translate(0.0, BRANCH3_LENGTH, 0.0);
      m = mult(m, rotate(10.0, [0, 1, 0]));
      scene[id] = createNode(m, renderCanopy3a, null, null);
      break;

    // 떨어지는 낙엽 (SceneRoot 직속, Trunk의 형제)
    case fallingLeavesId:
      scene[id] = createNode(mat4(), renderFallingLeaves, null, null);
      break;
  }
}

// --- 4. 전위 순회 (노드가 늘어나도 수정할 필요 없음) ---
function traverse(id) {
  if (id === null) return;
  stack.push(modelViewMatrix);
  modelViewMatrix = mult(modelViewMatrix, scene[id].transform);
  scene[id].render();
  if (scene[id].child !== null) traverse(scene[id].child);
  modelViewMatrix = stack.pop();
  if (scene[id].sibling !== null) traverse(scene[id].sibling);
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

  vPositionLoc        = gl.getAttribLocation(program, "vPosition");
  modelViewMatrixLoc  = gl.getUniformLocation(program, "modelViewMatrix");
  projectionMatrixLoc = gl.getUniformLocation(program, "projectionMatrix");
  uColorLoc           = gl.getUniformLocation(program, "uColor");

  cubeMesh   = createUnitCube();
  sphereMesh = createLowPolySphere(2);

  for (var i = 0; i < numNodes; i++) {
    initNodes(i);
  }
  initLeaves();

  var aspect = canvas.width / canvas.height;
  var projectionMatrix = perspective(45.0, aspect, 0.3, 50.0);
  gl.uniformMatrix4fv(projectionMatrixLoc, false, flatten(projectionMatrix));

  // UI 이벤트 연결
  var trunkSlider   = document.getElementById("trunk-slider");
  var trunkVal      = document.getElementById("trunk-val");
  var branch1Slider = document.getElementById("branch1-slider");
  var branch1Val    = document.getElementById("branch1-val");
  var windToggle    = document.getElementById("wind-toggle");

  trunkSlider.oninput = function(e) {
    trunkAngleY = parseFloat(e.target.value);
    trunkVal.textContent = trunkAngleY + "°";
    initNodes(trunkId);
  };
  branch1Slider.oninput = function(e) {
    branch1BaseZ = parseFloat(e.target.value);
    branch1Val.textContent = branch1BaseZ + "°";
    initNodes(branch1Id);
  };
  windToggle.onchange = function(e) {
    windEnabled = e.target.checked;
    initNodes(branch1Id);
    initNodes(branch2Id);
    initNodes(branch3Id);
  };

  render();
};

function render() {
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  // 바람 애니메이션 및 낙엽 갱신
  windTime += 0.03;
  if (windEnabled) {
    initNodes(branch1Id);
    initNodes(branch2Id);
    initNodes(branch3Id);
  }
  updateLeaves();

  // View 행렬 V에서 시작해 루트부터 전위 순회
  stack = [];
  modelViewMatrix = lookAt(eye, at, up);
  traverse(sceneRootId);

  requestAnimFrame(render);
}
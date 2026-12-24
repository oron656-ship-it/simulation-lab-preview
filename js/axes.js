/* World axes: full positive and negative axis lines; positive labels/arrows only. */
(function () {
  "use strict";

  function createAxes(THREE) {
    const axes = new THREE.Group();
    const L = 4.5;
    const T = 0.03;
    const geos = [];
    const mats = [];
    const texs = [];

    const defs = [
      { name: "X", color: 0xff4d4d, positive: [1, 0, 0], dimension: 0 },
      { name: "Y", color: 0x4dff4d, positive: [0, 1, 0], dimension: 1 },
      { name: "Z", color: 0x4d9dff, positive: [0, 0, 1], dimension: 2 }
    ];

    function vector(values) {
      return new THREE.Vector3(values[0], values[1], values[2]);
    }

    function makeLabel(text, color, position) {
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 128;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, 160, 128);
      ctx.font = "bold 72px Arial";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#" + color.toString(16).padStart(6, "0");
      ctx.shadowColor = "#000000";
      ctx.shadowBlur = 8;
      ctx.fillText(text, 80, 66);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texs.push(texture);
      const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
      mats.push(material);
      const sprite = new THREE.Sprite(material);
      sprite.scale.set(0.62, 0.5, 1);
      sprite.position.copy(position);
      axes.add(sprite);
    }

    defs.forEach(function (axis) {
      const size = [T, T, T];
      size[axis.dimension] = L * 2;
      const barGeometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
      const barMaterial = new THREE.MeshBasicMaterial({ color: axis.color });
      geos.push(barGeometry);
      mats.push(barMaterial);
      const bar = new THREE.Mesh(barGeometry, barMaterial);
      bar.position.set(0, 0, 0);
      axes.add(bar);

      const direction = vector(axis.positive);
      const coneGeometry = new THREE.ConeGeometry(0.11, 0.28, 20);
      const coneMaterial = new THREE.MeshBasicMaterial({ color: axis.color });
      geos.push(coneGeometry);
      mats.push(coneMaterial);
      const arrow = new THREE.Mesh(coneGeometry, coneMaterial);
      arrow.position.copy(direction).multiplyScalar(L + 0.08);
      arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
      axes.add(arrow);

      makeLabel(axis.name + "+", axis.color, direction.clone().multiplyScalar(L + 0.48));
    });

    const originGeometry = new THREE.SphereGeometry(0.075, 20, 16);
    const originMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    geos.push(originGeometry);
    mats.push(originMaterial);
    axes.add(new THREE.Mesh(originGeometry, originMaterial));

    axes.userData.dispose = function () {
      geos.forEach(function (geometry) { geometry.dispose(); });
      mats.forEach(function (material) { material.dispose(); });
      texs.forEach(function (texture) { texture.dispose(); });
    };
    return axes;
  }

  window.SimulationAxes = { create: createAxes };
})();

export interface AABB {
  min: [number, number, number];
  max: [number, number, number];
}

// Verifica colisión y devuelve el vector de empuje (MTV)
export function checkAABB(a: AABB, b: AABB): { hit: boolean, normal: [number, number, number] } {
  // 1. Calcular cuánto se superponen en cada eje
  const overlapX = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
  const overlapY = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]);
  const overlapZ = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);

  // 2. Si hay superposición en los 3 ejes, hay colisión
  if (overlapX > 0 && overlapY > 0 && overlapZ > 0) {
    let normal: [number, number, number] = [0, 0, 0];

    // 3. Encontrar el eje con la MENOR superposición (el MTV)
    if (overlapX < overlapY && overlapX < overlapZ) {
      // Empujar en X
      normal[0] = (a.min[0] + a.max[0] < b.min[0] + b.max[0]) ? -overlapX : overlapX;
    } else if (overlapY < overlapX && overlapY < overlapZ) {
      // Empujar en Y
      normal[1] = (a.min[1] + a.max[1] < b.min[1] + b.max[1]) ? -overlapY : overlapY;
    } else {
      // Empujar en Z
      normal[2] = (a.min[2] + a.max[2] < b.min[2] + b.max[2]) ? -overlapZ : overlapZ;
    }

    return { hit: true, normal };
  }

  return { hit: false, normal: [0, 0, 0] };
}

// Crea un AABB a partir de un centro y un tamaño
export function createAABB(pos: [number, number, number], size: [number, number, number]): AABB {
  const hx = size[0] / 2;
  const hy = size[1] / 2;
  const hz = size[2] / 2;
  return {
    min: [pos[0] - hx, pos[1] - hy, pos[2] - hz],
    max: [pos[0] + hx, pos[1] + hy, pos[2] + hz],
  };
}
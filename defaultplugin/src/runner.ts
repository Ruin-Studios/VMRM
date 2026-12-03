export type Out = { x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number, kind: string, sprite: number, roll: number };

export type Runner = {
    reset(): void,
    tick(sprites: (kind: string) => number, cap: number): void,
    count(): number,
    read(i: number, t: number, o: Out): void
};

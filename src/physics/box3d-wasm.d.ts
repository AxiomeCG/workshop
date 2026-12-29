/** What Workshop uses of box3d-wasm 0.2.0, which ships without types. */
declare module 'box3d-wasm/standard' {
  export type Vec = { x: number; y: number; z: number };
  export type Quat = { x: number; y: number; z: number; w: number };

  /** JavaScript handles: `delete` frees the handle only, `destroy` removes the object from the simulation. */
  type Handle = { delete(): void; isValid(): boolean };

  type Surface = { density?: number; friction?: number; restitution?: number };

  export type Shape = Handle & { setDensity(density: number, updateBodyMass: boolean): void };

  export type Body = Handle & {
    destroy(): void;
    createBox(options: Surface & { halfExtents: Vec; offset?: Vec }): Shape;
    /** The shape is not valid when the points have no volume. */
    createHull(options: Surface & { points: Vec[]; maxVertices?: number }): Shape;
    getMass(): number;
    applyMassFromShapes(): void;
    getPosition(): Vec;
    getRotation(): Quat;
    getWorldPoint(local: Vec): Vec;
    getWorldCenterOfMass(): Vec;
    /** A body that is asleep stays so, and forgets the torque, unless `wake` is true. */
    applyTorque(torque: Vec, wake: boolean): void;
    applyLinearImpulse(impulse: Vec, worldPoint: Vec, wake: boolean): void;
    setAwake(awake: boolean): void;
  };

  /** What holds two points together. `destroy` takes it out of the world, and the handle is still to delete. */
  export type Link = Handle & { destroy(): void; getConstraintForce(): Vec };

  export type PrismaticJoint = Handle & {
    getTranslation(): number;
    setTargetTranslation(meters: number): void;
    wakeBodies(): void;
  };

  export type RevoluteJoint = Handle & {
    getAngle(): number;
    setTargetAngle(radians: number): void;
    wakeBodies(): void;
  };

  export type World = Handle & {
    destroy(): void;
    step(seconds: number, subSteps: number): void;
    getAwakeBodyCount(): number;
    createBody(options: {
      type: 'static' | 'dynamic';
      position?: Vec;
      rotation?: Quat;
      linearDamping?: number;
      angularDamping?: number;
    }): Body;
    /** Body B slides along the X axis of `localFrameA`. */
    createPrismaticJoint(
      bodyA: Body,
      bodyB: Body,
      options: {
        localFrameA: { rotation: Quat };
        localFrameB: { rotation: Quat };
        enableLimit: boolean;
        lowerTranslation: number;
        upperTranslation: number;
        enableSpring: boolean;
        hertz: number;
        dampingRatio: number;
        targetTranslation: number;
      },
    ): PrismaticJoint;
    /** Both points stay together, and the bodies turn freely about them. */
    createSphericalJoint(bodyA: Body, bodyB: Body, options: { localFrameA: { position: Vec }; localFrameB: { position: Vec } }): Link;
    /** Both points stay this far apart. */
    createDistanceJoint(bodyA: Body, bodyB: Body, options: { localFrameA: { position: Vec }; localFrameB: { position: Vec }; length: number }): Link;
    /** Body B turns about the Z axis of `localFrameA`, through its position. Angles are in radians. */
    createRevoluteJoint(
      bodyA: Body,
      bodyB: Body,
      options: {
        localFrameA: { position: Vec; rotation: Quat };
        localFrameB: { position: Vec; rotation: Quat };
        enableLimit: boolean;
        lowerAngle: number;
        upperAngle: number;
        enableSpring: boolean;
        hertz: number;
        dampingRatio: number;
        targetAngle: number;
      },
    ): RevoluteJoint;
  };

  export type Box3D = { World: new (options: { gravity: Vec }) => World; HEAPU8: Uint8Array };

  export default function load(): Promise<Box3D>;
}

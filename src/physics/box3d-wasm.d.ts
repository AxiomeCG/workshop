/** What Workshop uses of box3d-wasm 0.2.0, which ships without types. */
declare module 'box3d-wasm/standard' {
  export type Vec = { x: number; y: number; z: number };
  export type Quat = { x: number; y: number; z: number; w: number };

  /** JavaScript handles: `delete` frees the handle only, `destroy` removes the object from the simulation. */
  type Handle = { delete(): void; isValid(): boolean };

  /** Two shapes meet when each has a bit of the other in its mask. Without one, a shape meets all the others. */
  export type Filter = { categoryBits?: number; maskBits?: number; /** Two shapes with the same one, under 0, never touch. */ groupIndex?: number };
  export type Surface = { filter?: Filter; density?: number; friction?: number; restitution?: number; enableContactEvents?: boolean; enableHitEvents?: boolean };
  type BodyType = 'static' | 'kinematic' | 'dynamic';

  export type Shape = Handle & { setDensity(density: number, updateBodyMass: boolean): void; /** The tag that events and rays name it by. */ getUserData(): number; /** This shape alone, whatever is in front of it. From inside of it, `fraction` is 0. */ rayCast(origin: Vec, translation: Vec): { hit: false } | { hit: true; point: Vec; normal: Vec; fraction: number } };

  export type Body = Handle & {
    destroy(): void;
    createBox(options: Surface & { halfExtents: Vec; offset?: Vec }): Shape;
    createSphere(options: Surface & { radius: number; center?: Vec }): Shape;
    createCapsule(options: Surface & { radius: number; center1: Vec; center2: Vec }): Shape;
    /** The shape is not valid when the points have no volume. */
    createHull(options: Surface & { points: Vec[]; maxVertices?: number }): Shape;
    getMass(): number;
    applyMassFromShapes(): void;
    getPosition(): Vec;
    getRotation(): Quat;
    getWorldPoint(local: Vec): Vec;
    getWorldCenterOfMass(): Vec;
    /** There at once, and its speed stays. */
    setTransform(position: Vec, rotation: Quat): void;
    getLinearVelocity(): Vec;
    setLinearVelocity(velocity: Vec): void;
    getAngularVelocity(): Vec;
    setAngularVelocity(velocity: Vec): void;
    setGravityScale(scale: number): void;
    /** As `isBullet`. */
    setBullet(on: boolean): void;
    /** Only a `dynamic` body has a mass, and gets it back when it is one again. */
    setType(type: BodyType): void;
    /** Gives a `kinematic` body the speed to be there after `seconds`. */
    setTargetTransform(transform: { position: Vec; rotation: Quat }, seconds: number, wake: boolean): void;
    computeAABB(): { lowerBound: Vec; upperBound: Vec };
    /** A body that is asleep stays so, and forgets the torque, unless `wake` is true. */
    applyTorque(torque: Vec, wake: boolean): void;
    applyForce(force: Vec, worldPoint: Vec, wake: boolean): void;
    applyLinearImpulse(impulse: Vec, worldPoint: Vec, wake: boolean): void;
    applyAngularImpulse(impulse: Vec, wake: boolean): void;
    setAwake(awake: boolean): void;
  };

  /** What holds two points together. `destroy` takes it out of the world, and the handle is still to delete. */
  export type Link = Handle & { destroy(): void; getConstraintForce(): Vec };

  export type PrismaticJoint = Link & {
    getTranslation(): number;
    getSpeed(): number;
    setTargetTranslation(meters: number): void;
    enableSpring(on: boolean): void;
    enableLimit(on: boolean): void;
    setLimits(lower: number, upper: number): void;
    enableMotor(on: boolean): void;
    setMotorSpeed(metersPerS: number): void;
    setMaxMotorForce(newtons: number): void;
    wakeBodies(): void;
  };

  export type RevoluteJoint = Link & {
    /** From −π to π: it says nothing of whole turns. */
    getAngle(): number;
    getMotorTorque(): number;
    setTargetAngle(radians: number): void;
    enableSpring(on: boolean): void;
    enableLimit(on: boolean): void;
    /** In less than half a turn each way. */
    setLimits(lower: number, upper: number): void;
    enableMotor(on: boolean): void;
    setMotorSpeed(radiansPerS: number): void;
    setMaxMotorTorque(newtonMeters: number): void;
    wakeBodies(): void;
  };

  /** Pulls body B to body A with springs of limited force. */
  export type MotorJoint = Link & { setMaxSpringForce(newtons: number): void; setMaxSpringTorque(newtonMeters: number): void; setMaxVelocityForce(newtons: number): void; setMaxVelocityTorque(newtonMeters: number): void };
  /** `setMotorSpeed`: how fast its length is to change. */
  export type DistanceJoint = Link & { setMaxMotorForce(newtons: number): void; setMotorSpeed(metersPerS: number): void };

  export type World = Handle & {
    destroy(): void;
    step(seconds: number, subSteps: number): void;
    getAwakeBodyCount(): number;
    /** When off, nothing falls asleep any more. */
    enableSleeping(on: boolean): void;
    createBody(options: {
      type: BodyType;
      position?: Vec;
      rotation?: Quat;
      linearDamping?: number;
      angularDamping?: number;
      gravityScale?: number;
      /** Does not go through what is thin, also when that moves. */
      isBullet?: boolean;
      enableContactRecycling?: boolean;
      enableSleep?: boolean;
      motionLocks?: { angularX?: boolean; angularY?: boolean; angularZ?: boolean };
    }): Body;
    castRayClosest(origin: Vec, translation: Vec): { hit: boolean; point: Vec; shapeUserData: number; shape?: Shape };
    /** Of the last step. */
    getContactEvents(): { /** Of what touches, or is about to. */ begin: { shapeUserDataA: number; shapeUserDataB: number }[]; end: { shapeUserDataA: number | null; shapeUserDataB: number | null }[]; hit: { shapeUserDataA: number; shapeUserDataB: number; approachSpeed: number }[] };
    /** Body B slides along the X axis of `localFrameA`. */
    createPrismaticJoint(
      bodyA: Body,
      bodyB: Body,
      options: {
        localFrameA: { position?: Vec; rotation: Quat };
        localFrameB: { position?: Vec; rotation: Quat };
        enableLimit: boolean;
        lowerTranslation: number;
        upperTranslation: number;
        enableSpring?: boolean;
        hertz?: number;
        dampingRatio?: number;
        targetTranslation?: number;
        enableMotor?: boolean;
        motorSpeed?: number;
        maxMotorForce?: number;
      },
    ): PrismaticJoint;
    /** Both bodies go through each other. */
    createFilterJoint(bodyA: Body, bodyB: Body, options: Record<string, never>): Link;
    /** Both points stay together, and the bodies turn freely about them. */
    createSphericalJoint(bodyA: Body, bodyB: Body, options: { localFrameA: { position: Vec }; localFrameB: { position: Vec } }): Link;
    /** Both points stay this far apart. With a spring of 0 Hz and a motor, only how fast that changes is held, by so much at most. */
    createDistanceJoint(
      bodyA: Body,
      bodyB: Body,
      options: { localFrameA: { position: Vec }; localFrameB: { position: Vec }; length: number; enableSpring?: boolean; hertz?: number; enableMotor?: boolean; motorSpeed?: number; maxMotorForce?: number },
    ): DistanceJoint;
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
        enableSpring?: boolean;
        hertz?: number;
        dampingRatio?: number;
        targetAngle?: number;
        enableMotor?: boolean;
        motorSpeed?: number;
        maxMotorTorque?: number;
      },
    ): RevoluteJoint;
    /** Springs bring the two frames together. How fast they go apart, and turn from each other, is held without any give, by so much at most. */
    createMotorJoint(
      bodyA: Body,
      bodyB: Body,
      options: { localFrameA?: { position: Vec }; localFrameB?: { position: Vec }; linearHertz?: number; linearDampingRatio?: number; maxSpringForce?: number; angularHertz?: number; angularDampingRatio?: number; maxSpringTorque?: number; maxVelocityForce?: number; maxVelocityTorque?: number },
    ): MotorJoint;
  };

  export type Box3D = { World: new (options: { gravity: Vec; contactHertz?: number }) => World; HEAPU8: Uint8Array };

  export default function load(): Promise<Box3D>;
}

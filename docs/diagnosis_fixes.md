# Diagnosis: bugs reported in the fixes round (Nov 2026)

Each item: what the user saw, and the cause found in web/index.html.

## Reported
1.1 Prone movement looks like swimming. Cause: the prone state of the Quaternius characters plays the `Swim_Fwd_Loop` clip (CLIPSETS.q.prone), lifted 0.4 m. There is no crawl clip in the library.
1.2 The body goes into cars and objects. Causes: the player is pushed out of a car only by a 1.5 m circle around the car center, so the hood and the trunk (cars are 3.6 to 6.3 m long) can be walked into. NPCs on a walk path never call collide(), so they pass through walls, props and cars. During the get-in walk the player position is set directly, without collision. Exit always uses the driver door point, even when it is inside a wall or another car.
1.3 Bus stop in the middle of the road. Cause: bus stops are drawn exactly at the OpenStreetMap node, and in OSM a highway=bus_stop node is usually placed on the road line itself. Benches and other OSM points use their raw position too. Street lamps are offset from their own road only, so near junctions they can land on another road. Trees from the data are never checked against roads.
1.4 People and traffic logic. Causes: NPC sidewalk offset is applied only on residential and tertiary roads, so on service and other drivable roads they walk 0.35 m from the center line. When a car approaches they flee directly away from the player, which keeps them in the car's path. Traffic lane offset is width/4, but parked cars sit at width/2 - 0.95, so the "blocked" check stops traffic behind parked cars for ever. There is no stuck detection.
1.5 Motorbike. Causes: bikes use the car steering model, so at speed the yaw rate is far above what the lean can explain (up to 3+ g), the handbrake drift applies to bikes, collision probes are car-sized circles against other cars, and the camera is the car camera.
2 Light props. Lamps, signs and bins are plain obstacles: a car always bounces off them at any speed.
3 Jumping. Obstacles have no height: the 2D collision blocks the player at any jump height, so a 0.95 m garden wall can never be crossed. Jump repeats while Space is held, has no coyote time or buffer, and full air control.

## Found while reading (not reported)
- Camera look-ahead jumps from 0 to 2.5 m on the frame you get in or out of a car.
- Car corners can enter buildings: two probe circles of radius 1 m do not cover a 4.7 x 2 m body.
- Car to car contact uses a 2.3 m circle, so long vehicles overlap at the ends.

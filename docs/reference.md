# Rallyhawks • Altai circuit

The lap measures 6,757 m in plan and lies on the shore of the Bukhtarma reservoir in East Kazakhstan (49.305° N, 84.111° E). The road is 6 to 14 m wide. `public/data/altai-course.json` holds the centreline, the widths, the crests, the bridge, the ford, the village street and two rough forks, all in world metres. `src/world/course.ts` turns it into the road. After the village the road climbs the 50 m ridge in the middle of the map and drops towards the lake in hairpins. A wooden bridge leads onto the island (`src/world/bridge.ts`). The road runs round it, over a jump, and back through a ford 24 cm deep, then climbs a narrow cutting over the saddle to the start. `level` fixes the road's height at the bridge and the ford, `bridge` leaves the lake bed as it is and takes the soil away, and `cutting` raises the earth banks. Reeds and boulders on the shore come from `src/world/shore.ts`. In the ford the surface is `water`: less grip, more drag, spray instead of dust. A car that falls off the bridge is put back on the road.

`hills` in `bake.ts` adds hills and hollows of up to about 9 m to the survey, and the road follows them. They stay away from the places in `calm` and run out at the lake.

About 16 bends have a radius of 12 to 15 m. Between them the road runs fast, so that they surprise. On the outside of each bend stands a higher earth wall, which shows the bend early and catches a car; the inside stays low.

Each side of the open road has one edge, never two: a guard rail where leaving it ends far below or in the lake (`railRuns` in `rails.ts`, decided on the ground before the banks are added), a raised earth bank everywhere else, with the fences on its crown. Each rail is of one make from end to end and unlike the one before it (`make`): steel beams, bare or with faded bands, timbers, or concrete blocks, on steel, wooden or concrete posts; dents, loose ends and missing posts are drawn per panel, rust runs on across the joints and only changes over tens of metres, while the collider behind them stays straight. Lines lead through the open steppe: earth banks beside the road (`bank` in `playground.ts`), old fences and snow screens on their crowns (`fences`), a power line (`wires`, `src/world/wayside.ts`), rows of birches (`birches`, planted by `forest.ts`) and whitewashed posts wherever the ground falls away (`courseMarks.ts`). Arrow signs, marker posts and stakes are breakables of `fences.ts` (`Mark`): the car knocks them over whole, and they stand again once it is far away. `markLook.ts` gives them their shapes, rust, flaked paint and mud; their reflective faces throw the headlights back (`thrownBack` in `lamps.ts`), strongly in the dark, hardly by day.

## The field airstrip

From 5,970 to 6,144 m (`airstrip` in the course file) the road is a strip of old concrete slabs, 6 × 2 m in six rows. `src/world/slabs.ts` holds where they lie, how they are tilted, which are gone and which are loose; the soil's worker, the wheels and the picture all read it. `soilMaker.ts` puts earth and grass into the joints and drifts of earth over the concrete. On a slab a wheel has the surface `tarmac` and leaves no ruts. Loose slabs rock: the wheels' load turns them about their middle, up to 14 cm at each end. The next car that meets the raised end hops; `ROCK` holds how fast they move and how high the hop is, on purpose more than real. Some lie nose up, so a lone car feels them too. The slabs' tilt is state: in multiplayer all cars must press the same slabs, and `step` runs once per physics step. `src/world/airfield.ts` builds the slabs, the shed, the hut and the windsock. `src/world/wreck.ts` makes a wreck of the new An-2 in `an2.glb`: it leans on a flat tyre, a propeller blade is gone, rudder and flaps hang, the paint is bleached and the cloth of the wings is torn (alpha test) over ribs measured from the wings' own skin. `SOLID` lists its colliders, which are there even if the model fails to load.

## Terrain

The drivable terrain covers 1,800 m on each side. The heights come from public elevation data at 80 % vertical scale. `tools/convert/altai_dem.py` bakes them again. The bed of the lake is invented.

One grid of 901 × 901 heights (2 m apart) feeds the mesh, the Rapier height field and the plants, all with the same triangle split. The mesh is drawn in 15 × 15 chunks with three levels of detail. Skirts hide the seams. In the coverage map, red records the road and the bare shore, green stores the signed offset from the centre of the road, blue controls dryness and alpha drives the poppy patches. The offset is relative to a 10.8 m road: inside the road it scales with the local width, outside it counts metres from the edge.

### The car

The car is a textured Sketchfab model (`CREDITS.md`: non-commercial use only). `tools/convert/car.mjs` turns the download into `public/assets/cars/vaz2108.glb`: all parts stay, grouped by what moves together. Its size and wheel positions are in `public/data/cars/vaz2108.json`; `sounds_like` names the car whose engine recordings it uses. `?car=swift` shows the earlier test car.

There are two of them; `AVAILABLE_CARS` in `src/menu/prefs.ts` lists them, `?car=fulvia` picks one. Whatever the code has to know about a car's shape (windows, wipers, lamps, dials, switches, hinges, seats, where the metal gives way) is in `src/car/shape.ts`, measured in the model. `setShape` is called once per loaded model, before it is taken apart; whoever keeps a copy of a number gets it by `onShape`.

### The Lancia

`tools/convert/fulvia.mjs` groups the parts of the download like those of the VAZ, straightens the front wheels and thins the mesh. The model has next to no interior, so `tools/convert/fulviaCabin.mjs` builds one: wooden fascia with dials, keys and warning lamps, console, pedals, seats, belts, door cards, roof lining, boot with a spare wheel, and an engine bay with the VAZ's engine at 85 %. On its result `tools/convert/fulviaDash.mjs` runs once (the download itself is not in the repository, so changes to the cabin go there): the cockpit of the real coupé with its mahogany board, Veglia instruments, leather and wooden wheel, and the rallies' additions to the roll cage (legs to the floor, door bars, harness bar, foot and corner plates, foam). It prints the numbers for `shape.ts`. The light in the cabin takes most of a minute; `DARK=1` leaves it out while trying things. Dials with `marks` get the white faces of 1970 (`face1970` in `src/car/instruments.ts`). Paint and chrome mirror the sky (`gleam`, at the end of `dirty` in `src/car/dirt.ts`). `test/fulvia.test.ts` checks the numbers against the finished model and drives it: 850 kg, front drive, softer and less powerful than the VAZ.

The Falcon is built in three steps: `falcon_build.py` (Blender), `falcon.mjs` (groups and thins), then once `tools/convert/falconDetail.mjs`: wheels with lumps and lettering, angular flares, X lamps, grille, winch, roof load, spare wheels, sharp stripes, windows that all face outwards, and the cockpit. It prints the places of the dials and switches for `FALCON` in `src/car/shape.ts`; `test/falcon.test.ts` checks that they fit. All parts outside share one picture of tones and signs (`TONES`, `SIGNS`). The blower stays as in the source model. Afterwards run `tools/convert/carSight.mjs falcon`.

Its three mirrors look back (`src/car/rearMirrors.ts`, `mirrors` in `shape.ts`): one picture of what is behind, drawn every second or third frame (`behind` in `src/look/quality.ts`), from which each glass takes the directions that its slightly domed surface reflects to the eye. Low plants are left out, trees are flat pictures (`REAR_LAYER`); the tier "Sehr niedrig" only mirrors the sky. Hard hits break the glass until the car is repaired.

### The VAZ

Its values are the `vaz2108` block in `public/data/cars_tuning.json`: 880 kg, front drive with a tight differential, about 158 hp that arrive above 4500 rpm, soft springs with long travel and strong rebound damping. `test/vaz.test.ts` drives it on a flat plane and holds the character in place.

- Lifting off in a bend (`updateLift` in `src/sim/arcade.ts`) makes the tail light and turns the car in. Power, opposite lock or a slide of more than about 30° ends it, so it cannot spin the car by itself.
- Power pulls the nose into the bend (`pull_yaw_accel`), like the locked differential does.
- In a slide `biteSlide` sheds sideways speed beyond what the tyres do and keeps part of it as drive (`slide_bite`, `slide_carry`), so the path follows the nose out of a handbrake turn.
- The box changes up at 87 % of the revs, earlier with a light foot (`shift_cruise_rpm_norm`).
- `src/car/bodyLean.ts` rolls and pitches the visible body above the wheels. It does not touch the physics.
- With both pedals down the front brakes hold back (`left_foot_share`), the gear stays in.
- It shoots away from rest and flattens out in the middle: the driven tyres bite harder up to 80 km/h (`launch_grip`), and the engine gives less from 50 to 105 km/h (`pull_high_speed_scale`). 0–60 km/h takes about 2.5 s.
- **From the driver's seat** (key C, preset `cockpit`): `src/camera/cockpit.ts` hangs the head on springs at `eye_cm` of the car file. It dives under braking, leans in bends, calms the horizon and looks where the car goes. The lens stays clean, and engine, ground and stones are louder than outside (`AudioSystem.setInside`, `PRESENCE`); the driver's own seat back is hidden.
- **The cabin** (`src/car/cabin.ts`): one material with eleven surfaces (plastic, seat cloth, carpet, felt, velvet, wrinkle paint, bare metal, belts, paint, lacquered wood, leather) from `public/assets/cabin.webp` (`tools/convert/cabin.py`). `tools/convert/cabinLight.mjs`, run by `car.mjs`, measures by rays how much daylight reaches each corner through the windows and what it is made of (`_LIGHT`). `roundEdges` splits the meshes so that hard edges bend and wear. Smooth surfaces mirror the windows, found by following the ray through a box. WebGPU allows 16 values between corners and pixels, so test new ones there and not only in WebGL.
- The driver (`src/car/driver.ts`) is not a recorded animation. Each frame it is decided where his hands, feet and eyes have to be, and his limbs follow.
  - `grips.ts`: each hand on its own. It holds the rim, lets it slip, lets go and takes hold again further round (one hand after the other), or leaves for the gear lever or the handbrake while the left one steers. `REACH` keeps the arms out of the view; the gloves open by a morph target made in `close()`. Fists roll round the rim with the forearms (`ROLLS`), and the left elbow stays inside the door (`build.room` in `shape.ts`).
  - `steeringWheel.ts`: the wheel one sees turns 6 times as far as the front wheels, starts and stops softly and has a top speed, as arms have. The front wheels themselves and the physics do not know of it. When it runs back fast, the hands let most of it slip through (`RUN` in `grips.ts`).
  - `posture.ts`: back, chest and head are springs that follow one another. A bend throws him outwards, then he braces himself; he breathes and leans after a hand that reaches out. His own bones do not face the way he does, so turns are given in his frame (`rest.on`).
  - `gaze.ts`: he looks where the road will be in a second, so the head turns before the hands.
  - Feet: right on throttle or brake, left on its rest or the clutch, heels on the floor. Places of levers and pedals are `controls` in `shape.ts`; `build.legs` makes his legs long enough. `levers.ts` cuts the levers and pedals out of the cabin so that they move.
  - In the cockpit view the camera goes with his head (`Neck` in `cockpit.ts`), damped by `SHARE`.
  - His overall (`src/car/sleeves.ts`): in your own car every triangle of the sleeves becomes nine on a curve (20 000 → 53 000 in all), the shoulders are closed when his trunk is left out of his own view, and the cloth has a weave worked out per pixel that fades before it flickers. Others' drivers keep the plain mesh. The pieces his pictures are cut into meet without an edge only because `tools/convert/driverSeams.mjs` evens them out (8° apart as baked). The folds are fixed in mesh and picture; they do not form anew as he bends his arm.
  - Other players' drivers do the same from `steer`, `gear` and `handbrake` in the car's state (`wire.ts`, spare bits of the flags).
- The co-driver (`src/car/passenger.ts`) sets himself down on the seat by his real outline, wobbles with the car, glances at the driver, blinks, and holds a tablet with the lap and the car on it (`src/car/tablet.ts`).
- **Engine voices** (`src/audio/rallyAudio.ts`): outside the exhaust; inside the block, the cabin's hum, the intake (chopped at the firing beat) and the gears. Stones (`stoneKnock`) are dull and deeper with size; `smoothGrains` takes the clicks out of the gravel recordings when they are loaded.
- **Worked-out engines** (`src/audio/engineSim.ts`, `madeEngine.ts`): falcon and fulvia have no recordings. Cylinder pressure, valves and the waves in the exhaust pipes are calculated for seven speeds on the power and four off it, in the worker while the game loads; firing order and pipe lengths (`V8`, `V4`) make the voice. The Falcon's blower is a loop of its own. `MADE` says how loud each part is. Cars with `sounds_like` use recordings.
- **Slides** (`slideSound`, `digLoop`, `sprayLoop` in `src/audio/rallyModel.ts`): earth shoved along plus two sprays of dull pebbles, by slip and speed; soft forest soil digs more and sprays less.
- **Sun shadows** (`src/look/shadows.ts`): one or two maps of fixed size for the world, moved in whole texels only, and one that rides with the car and sees nothing but the car (`CAR_LAYER`). The size must never follow the lens: the field of view opens with speed, and every edge would crawl. Tree shadows leave out the rustling of the twigs.
- **No sheen on plants and dry ground**: they are Lambert materials. A standard material keeps a grey highlight even at roughness 1, and against the low sun it covers grass and road as a flat pale veil. Only damp earth shines (`Earth` in `src/world/soilLook.ts`).
- **Grounds and cars** (`src/sim/ground.ts`): `FEELS` says how each kind of ground answers: gravel late and with long slides, forest floor at once but shoving earth along, hard ground directly. `grounds` of each car in `cars_tuning.json` says how well it pulls, stops and holds there; `loose` and `mud` come on top. 0-100 km/h on hard ground, gravel, forest, soaked forest (`SHOW=1 npx vitest run test/grounds.test.ts`): VAZ 5.6, 6.1, 7.5, 10.9 s; Fulvia 5.4, 6.7, 9.1, 14.1 s; Falcon 4.1, 5.3, 8.6, 16.6 s. Not every car suits every course.
- **Springs**: 14 cm up, 24 cm down. The last 45 % run into a stop that gets stiffer and gives a quarter back (`bump*` in `TYRE`), and a wheel pushes up with at most five times its share of the weight. The extra grip at speed (`computeStick`) is given to the tyres only, never to the springs; where wheels hang over a crest it holds the car down (`hangPull`). A rise also holds the wheel back (`OWN_HEAP`: not the tyre's own heap in soft soil), so springs never lift the car for free. `hold` lets it climb only as fast as the ground does over 3 m, and `settle` makes the body's hits on earth plastic: no bounce, speed lost to the furrow. In the air it falls with 9.81 and the driver can hardly turn it. `test/jumps.test.ts` keeps every flight below the ballistic height. `SPIN` says how far the driven wheels may spin per surface when pulling away; the handbrake locks the rear ones. Where a wheel would still come through its arch, `lean` in `carModel.ts` lifts the body.
- **Cabin close up**: `src/car/cabin.ts` lays grain, weave, stains and dust over the car's own textures (pictures by `tools/convert/cabin.py`; the pattern is fixed in metres to each rigid part). `src/car/instruments.ts` draws the four dials and the red display (gear, lap time); speed and revs are the car's, water and oil are played by `Engine`.
- **Scratched glass** (`src/car/windscreen.ts`): scratches store their direction, and only those across the light flash up, so they form rings around the sun; the wipers add arcs around their axles. Seen from inside only.
- **Dirt** (`src/car/dirt.ts`): body, windows and each tyre carry amounts of dust, mud, water and grass. Every ground fills its own with the metres driven (two thirds of the body: dust 100 s, mud 45 s of fast driving; tyres within seconds), dust on wet paint becomes mud, and the ford washes most of it off. One picture of splashes holds a height for each; what lies above 1 - amount is drawn, so more splashes appear and old ones grow. It sits thickest on the sills, behind the wheels and on the tail. On the windscreen the wipers' arcs stay nearly clean. Where water meets dirt (`Dirt.film`): the wind drives big drops off, which clean lanes into the dust; small ones dry to rims, the more so the dirtier they were; what is washed off settles along the lower edges and in the corners; a screen that is only damp smears under the wipers. Rain washes windows within seconds and the body slowly, from the roof down in tongues (`Dirt.shower`), faster at speed; wet ground and puddles (`puddleAt`) throw mud instead of dust.
- **Rain on the car**: `src/car/rainDrops.ts` follows up to 1024 drops (fewer on lower tiers) on the four sheets of glass: they land, merge, cling until they are too heavy, and run with gravity, wind, braking and bends, leaving lanes and beads. From about 50 km/h they creep up the windscreen and back along the sides. A coarse map (256 x 320) says how densely the fine drops stand in between; the wipers clear both. `src/car/rainGlass.ts` draws the large drops as one instanced mesh and the fine ones in the material of the dirty windows. Each drop is a lens that shows the last picture upside down, from a copy of 160 x 90 pixels (`src/look/glance.ts`). `src/car/rainOnCar.ts` ties it to the car and leaves out missing or open windows. Beads, rivulets and gloss on the paint are in `showered` (`dirt.ts`). All of it is skipped by uniforms when it is dry.
- **Falling rain** (`src/fx/rain.ts`): streaks in two boxes round the camera, placed in the vertex shader, as long as they fall within 1/42 s seen from the moving camera; none inside the car. A second draw call shows splashes on the ground.
- **Looking round** (`src/input/mouseLook.ts`): V hands the camera to the mouse in both views, V again or Esc hands it back and the view swings home. Look at the co-driver and he looks back.
- The motion blur leaves everything inside the car's box alone (`postU.toCar`).
- On a climb the engine carries 80 % of the car's weight up on top of its torque (`hill_pull`), so a steep hill feels nearly like the flat. `tools/check/altai.ts climbs` measures the five longest climbs.
- The engine tugs at the steering over uneven ground (`torque_steer`): under half a degree at the wheels, up to 60 km/h and fading out by 120, more visible at the steering wheel than felt.
- `src/audio/rallyModel.ts` and `rallyAudio.ts` add gear whine, stones on the floor and a rougher engine, all made in code.

### Damage

It lasts until the key F repairs the car. The car always drives on: engine and wheels stay, and power and steering lose at most about a tenth.

- `src/game/damage.ts` turns a collision (`fromCar`: where, which way, how fast, against what) into depth of the dent, paint, glass and lamps. `MADE` holds how earth, wood, stone, walls, iron and other cars differ, `PANES` and `LAMP_BREAKS` what glass stands. `?damage=0..1` starts beaten.
- `src/car/dents.ts` bends the metal: each dent is a hollow with a few flat faces and sharp folds. Only corners near the hit are worked out, at most 5 ms per frame. `refine` splits large triangles at the start. `aHarm` tells the material how dented, scraped and folded each corner is; `beaten` in `src/car/dirt.ts` draws scratches, primer, bare metal, rust and crumpled sheet from it. Dirt stays longer in dents.
- `src/car/glazing.ts`: the windscreen cracks, never in the middle of the driver's view. After three or four hard crashes, or a minute or two of driving with a badly cracked one (`FALLS` in `damage.ts`), it drops out and leaves splinters along its frame; the wipers then rest. The other panes burst, also from several smaller hits. Stickers go with the glass. `src/car/lampGlass.ts` breaks each of the ten lamps from its own hit point: cracked, holed, dead.
- `src/game/hinges.ts` and `src/car/panels.ts`: doors, hatch and bonnet spring open after a hard hit the doors only after a very hard one beside them (about 50 km/h; `lock`, `firm` and `TEARS`), swing with the car, slam, bend and tear off; the hatch never does. `Cutout` lets parts of one mesh be hidden or taken out without a second mesh, so a closed car draws as before. `src/car/engineBay.ts` moves the engine only while it can be seen.
- `src/car/slim.ts`: every mesh of a car has shorter lists of triangles over the same corners, behind the whole list in its index buffer: one for the shadow maps (3 mm off at most), and for the picture one (own car) or two (other cars), used where they are off by less than .65 pixels. Dents, bones and hinges move the corners and so the lists too; sheets that lie on each other (stripes, badges, labels) stay as they are, or one would come through the other (`layered`); a mesh that has just been bent is drawn whole until a worker (`slimmer.ts`, with meshoptimizer) has made its lists anew. The picture's lists of a closed, undented car leave out what no camera above the horizon can see: `public/assets/cars/<id>.sight.json`, made by `tools/convert/carSight.mjs` (some three minutes per car, needs a dev server). Run that again after a change of the GLB or of its meshes: a test fails until then if it is the GLB, and the game draws every mesh whole whose shape is not the one the list was made for.
- `src/game/wheelDamage.ts` bends wheels by up to 4 degrees after hard landings; `src/car/tyres.ts` squashes the tyres under load.
- Sounds: `crashModel.ts`, `fenceModel.ts`, `popModel.ts` and `cabinModel.ts` in `src/audio`, made in a worker while the game loads.
- `test/hits.test.ts` drives the simulated car into walls and banks and checks the dent.

### Switches, wipers and lights

1 headlights, 2 driving and fog lamps, 3 wipers, 4 washer (hold), 5 hazard lights, 6 cabin light, H horn, comma and full stop indicators, F repair. With V one looks at a switch and clicks it (`src/car/switches.ts`). The wipers (`src/car/wipers.ts`) start by themselves, in rain as fast as it falls (interval, slow, fast), clear dry dust in lanes, smear damp mud and leave ridges where they turn. `src/look/lamps.ts` lights road and lamps; dials glow and headlights come on where it is dark. Broken lamps give a patchy light or none.

### Living soil

Every road is a height map that wheels change (`src/world/soil.ts`). It has 4 cm cells in road coordinates and is 16 m wide. Each cell holds its height, how freshly it was torn up, how hard it is packed and how much still grows on it. Between the two distances in `forest` the road is damp forest floor, elsewhere dry gravel; they blend into each other (`earth`, 1 and 0).

- `soilTrack.ts` cuts the road into tiles of 5 m. A ring of 64 tiles (320 m) around the car is in memory. What wheels changed is kept when a tile leaves and laid over it again when it returns, so tracks of the last lap stay.
- `soilMaker.ts` makes a tile: it lays the road, drives 31 cars over it (`pass` sums up each wheel's stamps per row of cells), weathers it and strews stones and plants. A tile depends only on the road, so equal paths give equal ground on every client. `EARTH` holds every value that sets the feel.
- `soilWorker.ts` makes tiles beside the game. Where a wheel needs one at once, `need` makes it on the spot.
- `src/game/groundFeel.ts` passes the movement of the wheels on to the camera, and reports thumps to the camera and the sound. `FEEL` holds one value for gravel and one for forest floor. In the tyres (`TYRE` in `vehicle.ts`), `plough` and `float` make slides short in the forest and long on gravel, and `rutForest` and `rutGravel` pull wheels into ruts.
- `contact` gives the wheels their ground, grip and drag. `work` presses, digs and throws earth after each physics step. A wheel at rest sinks in until the earth under it is packed (`sit`): 3 to 5 cm on loose forest floor, about 1 cm where it is packed already or on gravel. Forest floor gives less grip and more drag than gravel, its ruts tug at the steering (`rutSteer` in `vehicle.ts`), and a sliding car shudders (`churn` in `groundFeel.ts`). `test/forestRoad.test.ts` holds the difference. Loose earth slides off steep edges.
- `soilLook.ts` colours and lights the map. The inner 10.8 m of a dry road take a shorter shader than the rim, with 24 texture reads instead of 44: the plain ground (`terrainTone`) and the river bed cannot show there. `soilGround.ts` draws it in tiles, finer near the camera; beyond the ring a plain ribbon shows the same colours. `roadFloor.ts` dresses the tiles near the camera with stones, low plants, litter and roots; they all read the same map, so they sink, lie down and disappear with it.
- `puddleField.ts` says where rain water stands: level sheets on flat stretches and in the sags of the road, a height every half metre, made with the map. The water shows wherever the soil lies lower than its sheet, so the ruts fill first and the outline is that of the ground. `weather.puddles` lowers all sheets together. `Soil.water` (the wheels, through `puddles.ts`) and the mesh of `soilGround.ts` (the height rides in `aAlong.y`) read the same numbers.
- `src/look/wetLook.ts` makes things wet: `soak` darkens every lit material of the world by `weatherU.wet`. Wet ground and puddles write the share they mirror into the alpha channel of the scene; `src/look/wetLight.ts` adds the reflection in the post chain: a short search in the picture itself (`mirrorSteps`), else the sky of `skyAt` with the car before it, shaken by rain rings and the waves of `ripples.ts`. Additive materials must leave alpha alone (`spareMirrors`).
- Only changed cells are sent to the GPU, tile by tile.
- The body of the car has its own ground 0.2 m below the road; the terrain mesh lies 0.45 m lower and is cut away under the map (`inside`).

A fork gets a map of its own. It ends where the map of the road begins, and `Soils` hands all of them to the wheels as one ground. Its memory (28 to 59 MB, and 11 to 24 MB on the graphics card) is there only while I am within 330 m or somebody else drove on it in the last 20 seconds (`rest` in `soil.ts`, `AWAY` in `soilGround.ts`); what wheels changed is kept, as on the lap.

The outer hills follow a coarser survey of the region. The ranges on the skyline are procedural. These distant meshes are scenery only. Yellow posts mark the crests. Direction boards sit outside bends.

### Driving in the rain

`main.ts` tells the car once a frame how wet the ground is and where water stands (`Vehicle.rain`). With 0 and no puddles the car computes exactly what it did before there was weather (`test/wetDrive.test.ts` compares with old runs).

- `src/sim/wet.ts` holds all the numbers (`WET`): grip and rolling resistance per surface, deeper and looser soil, a slightly looser tail, and arcade helps that let slides last longer but are easier to catch. Soaked tarmac needs about half as much road again to stop, gravel an eighth more.
- Each wheel asks `puddleAt` for its own water (`wheels[i].deep`, metres, the edge softened). Water holds a wheel back with the square of the speed, at most 55 % of its load, so a puddle on one side pulls the car round and none ever keeps it. Above about 55 km/h and 12 mm the tyre floats for half a second (`afloat`).
- `CarEvents` emits `puddle` (wheel, depth, speed, strength) just after a wheel has run in; camera, effects and sound listen.
- `src/fx/carFx.ts`: a wet road gives `haze` instead of dust, puddles two brown sheets to the sides (`fan`, `burst`), mud throws more clods. They use the pools that dust and lake water use already.
- `src/audio/weatherModel.ts` and `weatherAudio.ts`: rain outside, drops on roof and glass, hiss of the tyres, water under the floor, wind, and thunder far / 340 s after its flash (it waits while the game is paused). All made in code in the worker, when the sky first closes; silent loops are stopped.

### Forest and plants

- `src/world/foliage.ts` holds the atlas of twigs and leaves and the four barks. Spruce twigs and bark are photographs (`public/assets/twigs.webp`, `bark.webp`, made by `tools/convert/foliage.py`), larch and birch leaves are painted at load time; if the photographs are missing, painted twigs and plain bark take their place. Its mip levels keep their coverage, so crowns do not thin out with distance.
- `src/world/trees.ts` models spruce, larch, birch and snags from seeds in three details (close, middle, shadow) and draws a picture of each for the distance.
- `src/world/forest.ts` decides where which tree stands, colours every tree and bough on its own, bends them in the wind (`blown`) and swaps the details through a dither. What the graphics card holds of every list of trees is only changed where it differs (`fill`): whoever stays keeps his place (`settled`), and the order from near to far, which spares shading, is renewed every 5 m.
- `src/world/felling.ts` lets trees below `GROWN` (8 m) fall, taller ones always stand: `fellSpeed` is the speed that breaks a trunk of some radius, the energy for it is missing from the car. The fallen ones keep their place in the instance buffers, only their lean is above 1 (`packFall`); far pictures leave them out. They stand up again when the car is 420 m away. Near boughs are pushed out of the car (`brushed`) and never drawn inside it.
- `covers` in `meadow.ts` says what grows where: grey-green tussocks with bare soil on dry knolls, tall ripe feather grass, lush meadow in the hollows, reed on wet ground. `src/world/grass.ts` draws all four as photographed tufts (`public/assets/grass.webp`, made by `tools/convert/grass.py`), lower beside the road so that bends stay in sight. The terrain takes the same colours in the distance.
- `src/world/trodden.ts` remembers what was run over: wheels lay the grass flat the way they roll, the car's floor only brushes it, spinning wheels tear it out (`TYRE`, `BRUSHED`, `TEARS`). It rises again over about five minutes (`RISE`), so the track of the last lap still shows. The map is a square of 54 m around the car; what leaves it is kept in pieces. All plants and the ground read it (`troddenAt`), and other players' wheels write to it through `Soils.other`.
- Grass bends only where the bodywork touches it (`carContact` in `vegetation.ts`: `NOSE`, `FLANK`). Right before the lens plants are cut to below it (`belowLens`), or a bare ring would show around the driver.
- The plain ground near the eye is earth, straw and grit (`litterNearby` in `meadow.ts`, from `crumbs` in `src/look/paintings.ts`). Only the canopy colour far away sways with the wind. The terrain's coarser levels are always too far away for that layer, and where no tree stands nothing needs the floor of the woods, so `TerrainMesh` has four materials that leave out what cannot show (`Less`).
- Near the camera the grass is single curved blades, further out photographed tufts, and short dense grass fills the ground below both. All plants take the light of the ground they stand on (`litLikeGround`); on slopes a tuft's foot follows the slope, it stands between upright and square to it and grows taller, or steep banks would show bare earth with slanted rags. Blades and pictures share the same ripeness and shade so that no line shows where one takes over.
- Reed (`src/world/reeds.ts`) is modelled, not photographed: clumps of 15 stalks with folded leaves and plumes, in three details (about 2,000, 450 and 90 triangles) that dissolve into each other. The nearest ones cast shadows.
- Trees come in three steps: full model, lighter model with the same boughs and some of the same sprays, and pictures of the lighter model from eight sides (`portraits`, `VIEWS`; four are drawn, the others are their mirror images). The picture that fits the tree's own turn and the viewer's place is chosen, so its outline stays the same when it takes over. Change all three together.
- `src/world/herbs.ts` holds the flowering herbs of the steppe, the ferns and fireweed of the woods, and the carpet of the forest floor: moss, bilberry, wood sorrel, twigs, leaves, young fern and wood grass, each in drifts of its own. The fronds are photographs (`woodsArt.ts`).
- The floor itself (`woodFloor` in `meadow.ts`) is a photograph of needles whose colour changes over some 7 and 30 m: black humus, dry needles, fresh red ones, moss.
- The birches take trunk, boughs and the places of their leaves from `public/assets/birches.glb` (`tools/convert/birches.mjs`, `model` in `trees.ts`); without the file they are modelled like the others.
- `src/world/grove.ts` says where the deep forest lies: along the lap and the old road through it, 38 m to both sides. There `forest.ts` plants old ragged spruces and many young ones, low beside the road so that the next bend stays in sight; `understorey.ts` lays scanned roots, stumps, trunks, mossy rocks and branches (`woods.glb`, `tools/convert/woods.mjs`), those that are solid with colliders; `Look.under` adds mist, takes light from the sky and makes the sun's shafts stronger.
- `src/world/deadwood.ts` lays fallen trunks, stumps and mossy boulders between the trees, with colliders near the road.

The mood comes from `public/data/conditions.json`: a low golden sun and haze that hugs the ground (`src/look/fog.ts`), glows towards the sun and closes the horizon of the sky as well. The haze stays thin, so that the hills behind the next bend keep their colours. `src/look/post.ts` adds light shafts (`shaftTaps` in `quality.ts`), which grow with the distance and leave whatever stands close alone, and the warm grade.

All of them share the gusts of `breeze` in `meadow.ts`. 

## Horses

A herd of eight horses and a foal lives beside the lap. `src/world/herd.ts` decides what it does, without any graphics: it grazes, lifts the heads when the car is 120 m away, runs at 78 m, gallops along at the car's side at up to 16 m/s and turns away. Once per lap, after the start line, it is put on another pasture ahead of the car, as soon as it is out of sight and 260 m away. On one lap in three, by chance, that pasture lies at the road and the herd runs along (`?horses=1` always, `?horses=0` never), the others far off in the steppe. Pastures are found at the start: open ground without water, wood, steep slopes or anything a car would hit. While they run, each looks 4 and 9 m ahead and takes the free direction nearest to where it wants to go, round poles, trees, fences, houses and the aeroplane; the ground is checked once per 4 m (`open` in `horses.ts`). They keep clear of the car and have no collider. They are only to look at, so in multiplayer each player has their own.

`tools/convert/horse.ts` turns the model (43 MB, not in the repository) into `public/data/horses.bin` (0.5 MB): three levels of detail without textures, and the matrices of the skeleton for grazing, standing, trot and gallop. `src/world/horses.ts` mixes the two nearest of these per horse on the processor, puts slope and lean into the same matrices, and hands them over in one small texture; each level of detail is one draw call, the shadows one more up to 110 m. The coats (`COATS`) are colours per horse; the shape only tells where the coat is brighter, where points and socks are. The game runs without the file, only without horses.

## Garage of the main menu

`src/menu/workshop.ts` shows it; the room itself is `public/assets/garage.glb`, which `tools/convert/garage.mjs` makes from two downloaded models: a hall, and a workshop from which only some things are taken (`THINGS`: what, from where, to where). The tool moves the round stage of the hall from its alcove to the middle (`FROM`, `MIDDLE`), because the camera needs about 5 m on every side of the car, raises it, lays finer wood and concrete, and works out the soft shade in corners once, as vertex colours. The light belongs to the game (`LIGHT`, `LAMPS`, `lightLamps`, `furnish`): warm from the hanging lamps, cold at the far end. What shines in the room is rendered once into a small map, so paint and metal reflect it. If the file is missing, the menu works without the room.

## Village

- `src/world/village.ts` lays out lots along both sides of the street from one seed: house, gate, fence, shed, privy, garden, small things, trees. A second, plainer row stands behind. `worn` lists where grass is trodden down (`tread` in `playground.ts` draws it into the mask).
- `src/world/houses.ts` builds a house from a `HouseSpec`: log, plaster or board walls, slate or tin roof, carved window frames. `src/world/mesher.ts` collects the faces; `either(close, far)` gives a part a simple form for the distance. Each lot is one mesh and changes form at 80 m times the tier's `reach`. From 600 m on it goes without every face narrower than 10 cm (window bars, edges of boards), which leaves a third of the triangles; `Mesher` sorts them out by itself.
- `src/world/villageLook.ts` holds the one material (kind of surface per face, attribute `aSurf`) and the chimney smoke.
- `src/world/stones.ts`: every stone, from the outcrops to the gravel, is one of six views of five scans (`tools/convert/stones.py`). The scans are stored by direction from the middle of the stone, so colour and relief fit any number of triangles (720, 180, 80 or 20), and all stones of one level are one draw. Without the files the game makes its own shapes.
- `src/world/nearby.ts`: trees, trunks, stumps and rocks far from every road are solid only within 36 m of the car (at most some 180 at a time). `rock` there is the solid shape of a stone: a rough ball stretched to its size. A new stone is solid by itself unless `solid` says that something else sees to it.
- `src/world/boulders.ts`: stones of 0.2 to 0.56 m radius, beside the road and in the woods, are loose: the car knocks them away at about a quarter of their real weight. Bigger ones stay solid. They are back once the car is 170 m away.
- The season is early summer, when the poppies bloom: colours of the grass in `meadow.ts`, of the leaves in `forest.ts`.
- The chase camera (`KEEP` in `chaseCamera.ts`) never comes nearer than 5 m to the car's middle or lower than 2.1 m above it.
- `src/world/sky.ts`: a photographed sky (`public/assets/sky.webp`, made by `tools/convert/sky.py` from a Poly Haven HDRI) with its sun turned to the game's. The lake reflects it. Its clouds do not move. Another panorama needs its sun near 13 degrees of elevation, like the sun in `conditions.json`.
- `src/world/clouds.ts`: in every weather but the clear one the clouds are real volumes. A march through a layer of repeating 3D noise, with light from the sun and from the sky above, is painted into a picture of the whole sky (512 to 1024 pixels wide, horizon = circle), one small square per frame (`TIERS`). The sky fades from one finished picture to the next, and the wind carries both on. The picture holds amounts of light, no colours, so light, gaps and lightning change it at once. `skyAt` in `sky.ts` is the colour of the sky in a direction in every weather, for water, glass and paint; `U.skyColor` is its average. Under a clear sky nothing is drawn and no texture of it is read.
- `src/look/weatherLight.ts` turns `weather.air` into light, haze, exposure and grade: three moods (`DRY`, `WET`, `MIST`) mixed over the evening of `conditions.json`. Only uniforms change. Without a sun the shadow maps are not drawn at all; `shadeUnderCar` in `airLight.ts` keeps the car on the ground then. `airU.sun` (1 = clear evening, 0 = no sun) belongs on everything that glints or glows by itself, `inWeather` on everything painted with golden light, and `standsOut` lets the far ranges sink into haze and cloud.
- `src/world/lightning.ts`: `flashAt` is where a flash stands; about half of them show a branched bolt.
- Uniforms of the weather must come from `src/look/shared.ts`: things in `steady` groups get others only every 32 pictures.
- `src/world/mountains.ts`: the ranges on the skyline are real ones, the Kuray basin in the Altai with the North Chuya range, seen from its floor; where the basin is open or its rim flat, the ranges around the Uimon steppe and by the Shapshal stand in (`VIEWS` in the tool). `tools/convert/mountains.py` paints them from public elevation data (about four minutes, `--draft <name>` for a quick look) with the light, the shadows and the haze of `conditions.json`: run it again after a change of the sun there; a test compares the two. `calm` in the tool fills what the nearer ranges hide with an even slope, because they let it shine through in cloudy weather. Three ranges stand behind each other as rings 7 to 8.6 km away, one draw in all. They leave no depth, so the post chain takes them for sky. Without the picture `panorama.ts` shows its own plain ranges.
- `src/world/hills.ts`: the land from the border of the drivable square out to 6.5 km. `tools/convert/hills.py` takes the survey around the track, raises the land behind the square, cuts ridges and gullies and bakes light, shadows, woods, rock and grass into one picture that runs around the square as the rings of the mesh do. Two braided rivers come down between old terraces (`RIVERS`), fans of rubble lie below the gullies, cart tracks lead away (`TRACKS`) and herds are specks (`HERDS`). The woods thin out from closed stands to single trees: those next to the square are trees of their own (`hillTrees`, a few thousand more in the forest's one draw of far pictures), the rest are in the picture. The mesh has larger triangles where the land is even (`thin` in the tool, `split` in `hillsGeometry`), and none on the bottom of the lake. The colour is final; only the game's haze comes on top, and close to the square the same gusts as over the meadow. Without the files `panorama.ts` shows its plain hills. Its sun must be the one of `conditions.json` too.
- `src/look/mirror.ts` draws shore, trees and car once more from below the lake, into a picture of .33 to .5 of the screen's width (`mirror` in `quality.ts`). It only runs while water lies ahead of the camera, keeps the shadow maps as they are, and leaves out low plants, ground and particles. The reed has a plain stand of its own there (`MIRROR_LAYER`). Without it the lake shows the plain sky.
- `src/world/ripples.ts` is a wave tank of 16 m around the car. Wheels push water, spray falls back into it, and foam stays in the track. It is for the eye only; the physics does not read it.
- `src/world/square.ts` builds the monument and the shop on the village square and loads the downloaded models (`public/assets/village.glb`, made by `tools/convert/props.mjs`). The village drives the same if they fail to load; their colliders come from `PROPS`.
- The square is a fork (`square` in `altai-course.json`) that passes the monument on the short side. `squareEdge` in `path.ts` tells the soil, the terrain and the plants where its open ground lies, so that no verge shows between the two lanes.
- `src/world/fences.ts`: panels of 2 m, gates and firewood piles. Whatever the car touches breaks at any speed, costs up to 4.5 % of it and stands again when the car is 160 m away. It breaks into rigid lumps of pales and rail with the weight of pine or iron (`timber`), which fall, slide and lie still; at most 110 pieces and 384 boxes per material. Posts leave stumps and the next panels are pulled askew. Houses, sheds and the bridge's railing do not break. The sounds are made in code (`src/audio/fenceModel.ts`).
- `src/world/rails.ts`: guard rails, placed by themselves where the outside of a bend falls away by more than 2.2 m or any edge by more than 4.5 m; not in the village, the woods, the ford or on the bridge. They don't break: a car that touches one is led along it, loses speed by how squarely it came and has its nose turned back.

## Quality and loading

`QUALITY` in `src/look/quality.ts` has four tiers: high, medium, low and minimal ("Sehr niedrig", for old computers). The menu's setting is kept in the browser; auto picks by measured frame times (`src/look/autoQuality.ts`), and `?quality=high|medium|low|minimal|auto` sets it for one visit. `src/world/sight.ts` leaves out what hills hide.

`src/look/ahead.ts` has shaders compiled side by side where the browser can, and the sound files load while the world is built, not after it.

What keeps the start short:

- **Workers beside the page.** `src/world/baking.ts` has the ground's grids (`bake.ts`: heights, banks, masks, slopes) made in a worker while the page loads the car; `src/look/painter.ts` does the same for the seeded pictures of `paintings.ts` (earth crumbs, splashes, lens dirt, noise). Neither file may import three. Without workers the page makes the same bytes itself, as the tests do. `painted()` must be waited for before the first picture.
- **One shader for what looks the same** (`ahead.ts`). `shareInstancing` hands the places of every `InstancedMesh` over as vertex attributes; three's numbered blocks gave each heap of stones a program of its own. It also closes a gap in three: places changed just before another shader first reads them were never sent. `shareBuilds` uses a shader's text again for every picture with the same outputs (scene, lake, mirrors). On the Lada at low quality that is 315 texts and 174 programs in place of 565 and 367.
- **Nothing is left for the first metres.** `playground.expect` has the road at the start made early, and each `SoilGround` carries a hidden piece with the near look, so that `showEverything` also builds the looks of side roads nobody has reached yet.

A frame counts for at most 0.1 s (`LONGEST_FRAME`), so down to 10 fps the game runs at full speed. A file that fails to load is asked for once more. If the game cannot go on (a file is missing, the browser takes the graphics card away, five bad frames in a row), `src/hud/notice.ts` says so and offers to load the page again. A single bad frame is skipped.

## Multiplayer

Up to four players drive the lap together. The page has no server: one player opens a room in the menu and is its host, the others join with its five-character code or with a link (`?room=<code>`). PeerJS' public broker only introduces the browsers under the code; after that they are linked directly (WebRTC), each guest to the host, who passes on what the others say. Players in a room can see each other's network address, and the page says so. `?broker=host:port` uses another broker, such as `npx peerjs --port 9123 --path /` for a test on one computer. Some company and mobile networks block direct links; there is no relay.

- `src/net/wire.ts` holds what is said: a car's state in 64 bytes, 20 times a second, and a few words as text. Everything that arrives is checked and cut to size. Raise `PROTOCOL` with every change that older pages would not understand.
- `src/net/session.ts` is the room: who is there, the host's clock, the common start. The race starts 4 s after the last player has loaded, or 75 s after the host's click. Whoever comes later drives off at once. Who is silent for 12 s is out, but not while loading. If the host leaves, the others drive on alone.
- `src/net/peer.ts` makes the links, and is loaded only for a room.
- `src/net/rival.ts` is another car in this world's physics. Each browser works out its own car alone. The others' cars are drawn to where their drivers say they are, carried on by up to 0.35 s, and give way when they are pushed. So each side feels the crash in its own world.
- `src/net/otherCar.ts` is what is seen of it: the model with plain materials, rolling and steering wheels that follow the ground, a driver, lamps, and the dents its own browser has told about. It has no panels that open, no dirt and no broken glass. It must not change `SHAPE`, which belongs to the own car. Its paint and stickers are split into small triangles (`EDGE`), so that a dent does not push the paint through the stripes and numbers.
- `src/net/field.ts` ties them to the race: the grid (`GRID`), the countdown, names over the cars, their engines and the order on the road.

The world is shared (`src/net/common.ts`, `src/world/broken.ts`): fences, signs, trees and stones that one car knocks over lie there for everybody, also for who joins later, and stay so until the race ends. The ruts of the others are worked out in each browser from where their cars drive, so they agree closely but not to the millimetre; passes over road that is not in memory are kept and done on arrival. Horses are each player's own. The weather is the host's, and the pause menu of a guest says so. The pause menu does not stop the race; the car brakes by itself meanwhile. R puts the car back on the road; cars that are put into each other pass through until they are apart. Lap times come from each player's own clock, and nobody checks them.

## Clock and recovery

The local clock starts above 5 km/h in the horizontal plane. It uses the 120 Hz simulation clock. Below 10 fps a client runs behind wall time. Do not use these times as an online race authority.

Drive forwards through three broad timing lines in order at 25%, 50% and 75% of the route. Each line extends 100 m to either side. Finish between the posts in the forward direction. The clock interpolates the crossing within a physics step. There is no penalty for grass. If you miss a timing line, the clock continues until you complete the sequence. The best time applies to this session.

R and automatic recovery return the car to the road. The clock keeps the elapsed time and the sectors already reached. A reset does not count as a crossing. Driving off the physical map at ±900 m on either axis or into deep water also triggers recovery.

## Tests

Run `npm test` for the unit and integration tests. Run `npm run test:handling` for the driving check. The test uses the shipped DEM and the VAZ. It launches a fresh car 55 m before each crest with a steering and speed controller. The table reports the mean speed and maximum absolute lateral offset within 12 m of the crest. Air time is the longest continuous interval with all wheels off the ground in the measured run. Two laps follow in a steady and in a fast style, the first from rest and the second with a flying start. The controller also drives 24 times through the tight forest bend, four times through the whole forest and once over both forks. `npm run test:handling -- steady`, `-- fast`, `-- crests` and `-- soil` run one part each, side by side if you like. `CAR=swift` drives another tuning. The controller is for repeatable comparisons only. The results do not predict human lap times.

The application entry point is src/main.ts. Circuit logic lives in src/game/circuit.ts. The driving check lives in tools/check/altai.ts.

---

# Historical reference

The remainder of this file describes an earlier game. Menus, career, stages and the old browser checks do not describe the active build.

# Technical reference

This page gives the technical details of the web game: the controls, the URL options,
the systems and the tools. The text is in ASD-STE100 Simplified Technical English.
For the story of how the game was made, read [the making-of](making-of/README.md).

## Contents

- [Development](#development)
- [Menus](#menus)
- [A stage run](#a-stage-run)
- [Settings](#settings)
- [Saves](#saves)
- [Career](#career)
- [Ghosts](#ghosts)
- [Stages](#stages)
- [Keys and gamepad](#keys-and-gamepad)
- [URL options](#url-options)
- [The look](#the-look)
- [Weather](#weather)
- [Quality tiers and performance](#quality-tiers-and-performance)
- [Browsers](#browsers)
- [Effects](#effects)
- [Damage](#damage)
- [HUD](#hud)
- [Audio](#audio)
- [Handling tests](#handling-tests)
- [Asset conversion](#asset-conversion)
- [Checks in a browser](#checks-in-a-browser)

## Development

You need Node 24 or later.

```sh
npm ci
npm run dev        # http://localhost:5173/
npm test           # unit tests
npm run test:handling   # headless handling tests (all cars, both surfaces)
npm run build      # production build into dist/, served under /backroad-rally/
```

### The build and the cache

- **Content hashes.** The build gives each file in `public/` a content hash
  (`vite.config.ts`) and adds it to each URL that the game fetches at runtime:
  `data/fx.json?v=422aaad973` (`src/data.ts` `publicUrl`). GitHub Pages lets browsers
  keep each file for 10 minutes (`max-age=600`). After a deploy, a normal reload gets
  the new page, the page gets the new bundle, and the bundle asks for each changed file
  with a new URL. Files that did not change keep their URL and stay in the cache.
  `tools/check/cachebust.mjs` tests this.
- **Compressed models.** GitHub Pages compresses text files, but not binary files. The
  build thus compresses each GLB with gzip to `.glb.gz` (stages −23 to −34%, cars −84%),
  and the game unpacks it with `DecompressionStream` (`src/data.ts` `loadGlb`).
- **Chunks.** three.js (290 kB with gzip) and Rapier (1.7 MB with gzip, with its
  WebAssembly inside) are separate chunks. They change only when a dependency changes, so
  a deploy of new game code does not download them again.
- **Prefetch.** When the menus show, the game fetches in the background what a run on the
  backdrop's stage needs in addition: the effect, damage and HUD data, the rival lines and
  the car models. The stage files are already in the cache, because the backdrop is that
  stage. A stage page starts its small data files together with the big ones.

### Load time

Measured with `tools/check/load.mjs` (20 Mbit/s, 20 ms latency, a cold cache, headless
Chrome on the integrated GPU, `tools/check/serve.mjs`):

| | Before (slice 10) | Now |
|---|---|---|
| Title: time | 8.2–8.4 s | 8.1–8.6 s |
| Title: download | 7.49 MB, 33 requests | 6.43 MB, 35 requests |
| Quick stage (wales) from the title: curtain up / countdown | 6.5–7.0 s / 9.0–9.5 s | 6.6–7.4 s / 9.1–9.9 s |
| Quick stage: download | 6.56 MB | 5.41 MB |
| Again, with the cache: title / stage | 2.9 s / 3.1 s | 3.0 s / 3.2 s |
| A deploy of new game code: JavaScript to download again | 2.03 MB | 0.10 MB |

The time is mostly not the network: the build of the stage, the warm-up of every shader
(about 1.1 s) and the auto quality measurement (1.5 to 2.5 s) are behind the curtain. The
warm-up now draws every mesh of the stage, so that no shader compiles during the run.

## Menus

The game opens on the title screen. The menus are in `src/menu/`. They are lowercase
Inter text on light panels, as in the original.

| Screen | Contents |
|---|---|
| Title | career, quick stage, time attack, settings |
| Career hub | The season, the group and the era, your points and place, the restarts left, the four rallies with their stages, then "start rally", "next stage" or "rally results", "standings", "new career", "back" (see [Career](#career)) |
| Garage | The car and its livery, the spec sheet and the bio, "choose stage" ("start rally" in the career: the season's cars only), "back" |
| Stage select | The stage (with its flag), the direction, the time of day, the weather, the best time, "start", "back" |
| Loading card | The stage name, the location, the length, the direction, the time of day, the weather, the mode, the car and the controls |
| Rally results, standings, season complete | After each rally of the career (see [Career](#career)) |

- **Quick stage** has half damage (`menu.json` `quick_damage_level`). **Time attack** has no
  damage. Both race the ghost of your best run and the rival ghosts (see [Ghosts](#ghosts)).
- **Time of day and weather.** "(default)" is the stage's own choice for the direction.
- **Locked cars and liveries.** A fresh save has the swift and the pip (`career.json`
  `start_cars`). The other cars and the bonus liveries are locked, as in the original: the
  car is out of focus under a turning padlock, and "choose stage" is refused. The career
  unlocks them. `?unlockall` unlocks all of them for development.
- **The backdrop** is a live diorama: the stage of the selected location, with the selected
  car parked on the road and a camera that turns around it (`menu.json` `diorama`). The car,
  the livery and the time of day change at once. A different location or weather loads the
  page again behind the curtain, with the menu as it was. The diorama has no crowd, no
  effects and no engine sound.
- **Music.** The menu tracks play (`audio_mix.json` `menu`). The song continues when the
  backdrop changes. The bottom right shows the song.
- **Input.** Keyboard, mouse and gamepad move one highlight:

| Action | Keyboard | Mouse | Gamepad |
|---|---|---|---|
| Choose a row | Up / Down (or W / S) | Hover, or the wheel | D-pad or left stick |
| Change a value | Left / Right (or A / D) | Click the value or ‹ ›, right click for −1, hold an arrow to repeat | D-pad or left stick |
| Select | Enter or Space | Click | A |
| Back | Esc or Backspace | | B |
| Next song | . (, for the previous) | | Right shoulder |

### Page flow

The menus and a stage run are separate page loads. When you start a stage, quit a stage
or change the backdrop, the page loads again. Thus the old stage releases all its memory.
`sessionStorage` keeps the screen, the selections and the song for the next page. A stage
run from the menus has an address like
`?mode=quick&stage=wales&car=pip&livery=1&cond=stage&weather=stage`. A career stage has
`?mode=career`: the page takes the stage, the car and the livery from the save, not from
the address. An address with
`?stage=`, `?car=` or `?autopilot=` and no `?mode=` goes directly to the stage, as before
the menus (for development and the check scripts).

### Loading indicator

All waits between screens show one loading indicator: the lowercase word "loading" and
three dots that pulse, in Inter, in the soft ink of the menus (`src/menu/busy.ts`,
`.busy` in `src/style.css`). It tells you what loads:

| Where | Text | Position |
|---|---|---|
| The first load, before the game code starts | loading | On the curtain, to the right of where the menu panel comes |
| The menus while the backdrop builds or changes (another location or weather) | loading, then rally phrases (see below) | On the curtain, halfway between the right edge of the panel and the right edge of the screen |
| The loading card of a stage | loading stage, then rally phrases (see below) | In the card, where the card had "loading" |
| Quit to the menu, or a career rally that is complete | loading | On the curtain |
| The career's next stage | loading stage | In the loading card of the next stage, which comes down over the results |
| The garage, while the model of another car downloads | loading car | Over the car, on a small light panel |

"Preparing graphics" is the shader warm-up and the auto quality measurement (see
[Auto quality](#auto-quality)). On a first visit it can take several seconds.

These rules apply:

- The indicator waits 0.25 s, then fades in. A short wait (a car from the cache, a
  restart) shows nothing.
- When a page goes to the next page, it keeps its curtain and card in `sessionStorage`
  (`backroad-rally.boot`). `index.html` shows them again before the first paint of the
  next page, with the indicator already on. Thus the screen does not go blank between
  the pages, and the indicator does not wait again.
- The animation changes only the opacity. The browser's compositor runs it, so the dots
  keep their movement while the main thread builds shaders. Before the warm-up starts,
  the game changes the text and lets the page draw one frame.
- During the shader warm-up and the auto quality settle, the text is a rally phrase,
  for example "warming the engine", "checking the oil" or "reading the pace notes"
  (`GETTING_READY` in `src/menu/busy.ts`, 18 phrases). A new phrase comes every 2.5 s,
  in a random order with no repeat until all have shown. A timer on the main thread
  changes the phrase, so a phrase can stay longer while shaders build.
- The indicator is in the curtain or in the card. It fades with them (0.6 s on a stage,
  0.8 s in the menus). When they are gone it has `display: none`, so it costs nothing
  during a run.
- With `prefers-reduced-motion`, the dots do not move: the text is a static
  "loading...".
- `index.html` preloads the Inter font of the indicator. The font has `font-display:
  block`, so without the preload the text was invisible until the font loaded.

## A stage run

A run has these steps:

1. The loading card stays until the stage draws steadily: 45 frames in sequence under
   25 ms (at least 1.5 s, at most 6 s). Then it fades out in 0.6 s. The simulation does not
   start before this.
2. An intro card shows for 2.5 s.
3. A 3-2-1 countdown starts. The clock starts on "go".
4. You drive about 3 km to the finish arch.
5. The car coasts for 3 s. Then the results show: the time, the penalties, the total and,
   in quick stage and time attack, the best time ("new best time" when you beat it) and the
   rival ghosts that raced. Select "restart stage", "choose another stage" or "main menu".
   In the career, the results show the stage with all the rivals (see [Career](#career)).

**Pause in the Altai game.** P, Esc or the gamepad's Start stop the game and start it again (`src/game/pause.ts`).
Car, clock, effects and sounds stand still and nothing is drawn meanwhile. The menu is
`src/hud/pauseMenu.ts`; main.ts joins the two.

**Pause menu.** Esc or the gamepad's Start opens the pause menu: resume, restart stage, recover
car (+5 s), settings, quit to menu. In the career, the menu shows the restarts that are
left, and "quit to career" keeps the career at this stage. The pause stops the simulation, the stage clock, the
effects and all sounds except the music and the menu sounds.

These rules apply during the run:

- The car can go more than 12 m off the road for 0.4 s. Then the game puts it back on
  the road a few metres behind. The car is stopped, and you get a +5 s penalty.
- R (recover) does the same, with the same +5 s penalty.
- Enter restarts the stage (outside the menus).
- A sufficiently hard crash wrecks the car. The car coasts to a stop, and the run ends as
  "dnf · terminal damage".

## Settings

The settings screen is in the title menu and in the pause menu
(`src/menu/settingsPanel.ts`). A change applies at once and is saved at once.

| Page | Row | Values (default) |
|---|---|---|
| settings | camera | near / default / far / top (default) |
| | field of view | 30–56° in steps of 2 (the camera's own, 40°) |
| | stability assist | off–100% in steps of 25 (100%) |
| | counter-steer assist | off–100% in steps of 25 (100%) |
| | traction assist | on / off (on) |
| | speed units | km/h / mph |
| | speed display | number / dial |
| | hud size | 80–130% (100%) |
| | ghost of best run | on / off (on). It applies at once. |
| | rival ghosts | off / 3 / all (3). Quick stage and time attack race 3 or all nine rivals. The career races all of them unless the setting is off. It applies at the next start. |
| sound | master, music, effects, engine, tyres and surface, crowd, ambience, weather, interface | off–100% in steps of 10 (master 80%, the groups 100%); sound on / muted |
| display & graphics | display | window / fullscreen |
| | graphics quality | auto / low / medium / high (auto) |
| | frame-rate limit | 30 / 60 / 120 / 144 fps / uncapped (60) |
| | render resolution | auto / 100% to 50% in steps of 5 (auto) |
| | draw distance | near / medium / far / max (far) |

- The assists multiply the car's own assist values (`cars_tuning.json`). At 100%, the car
  is the same as in the handling tests.
- **Graphics quality.** Auto is the adaptive ladder (see
  [Auto quality](#auto-quality)). The original's highest tier, "epic", is high here: the
  web version has no higher tier.
- **Render resolution and draw distance are separate knobs.** Render resolution draws fewer
  pixels, and the browser stretches them to the window. "Auto" lets the quality ladder set
  it. Draw distance sets how far trees, shrubs and plants show.
- **Frame-rate limit.** The game loop skips the display's frames that come too early. Auto
  quality then counts a frame as slow only when it is later than the limit allows.
- **The debug panel** (F3) is off by default.
- **The stutter recorder** (REC, top right; `src/hud/recorder.ts`, temporary) notes every frame of a drive: place, speed,
  and the time for physics, car, world, mirror and picture. STOP saves a JSON file and lists the worst stutters.
- The original had four volume rows on page 1. The web version shows all nine mix groups
  on their own page.

The settings stay in the browser (`src/settings.ts`), with one `localStorage` key for each
section:

| Key | Contents |
|---|---|
| `backroad-rally.hud` | `v`, units, speed display, HUD size, the debug panel |
| `backroad-rally.game` | camera, field of view, stability, counter-steer, traction assist, ghost, rival ghosts |
| `backroad-rally.display` | quality, frame-rate limit, render resolution, draw distance |
| `backroad-rally.audio` | master, mute, the volume of each group |
| `backroad-rally.run` | the last selections: stage, direction, time of day, weather, car, livery |

## Saves

The save is in `src/game/save.ts`, under the `localStorage` key `backroad-rally.save`. It
has a version number (now 1).

| Field | Contents |
|---|---|
| `best` | The best total time (penalties included) for each mode, stage, direction, car and weather, for example `quick:finland:fwd:swift:clear`, with the car and the date. The original kept one time for each car group. |
| `unlocks` | `groups`, `cars`, and `liveries` (the cars with an unlocked bonus livery) |
| `career` | The career in progress (see [Career](#career)), empty until a career starts |

- A missing, unreadable or damaged save loads as the defaults. The game keeps each field
  that is still valid. The career has its own check: each field that is not valid goes back
  to its default.
- The ghosts of the best runs are not in the save. Each ghost has its own key (see
  [Ghosts](#ghosts)), so a bad ghost cannot damage the save.
- An older save is migrated. A save from a newer version keeps the fields that this version
  knows.
- Only finished runs in quick stage and time attack record a best time. A retirement does not.

## Career

The career is in `src/game/career.ts` (the rules) and `src/menu/menu.ts` (the screens). It
uses `career.json` format 2, as the original.

- **Seasons.** There are four seasons: group 2 (1960s), group 4 (1970s), group b (1980s) and
  group a (1990s). Each season has four rallies. Each rally has two stages: forward, then
  reverse. The time of day and the weather are fixed for each stage.
- **Cars.** The garage shows only the cars of the season. You select the car and the livery
  at the start of each rally.
- **Service and damage.** At the start of a rally the car is repaired. Damage stays between
  the two stages of a rally, at the career's damage level (`damage_level` 1.0). The damage
  lights show the damage from the stage before.
- **Restarts.** You have three restarts in each season. When you restart after the result
  is saved, the stage goes back to how it was before the start, and the rivals keep their
  times.
- **Save.** The game saves after each stage and at the start of each stage. "Quit to career" keeps
  the career at the current stage.
- **Results.** After each stage: the stage table with the nine rivals (position, stage time,
  gap, the rally total from the second stage, a note for a rival that crashed). After the
  last stage of a rally: "continue · rally results". Then the rally results (total, gap,
  points), the season standings and, after the last rally, the "season complete" card
  with the unlocks.
- **Unlocks.** A finished season unlocks the next group and its cars. A season podium (first
  to third) unlocks the bonus livery of each car that you drove in that season.
- **New career.** "New career" starts again from group 2. The unlocks and the best times
  stay.

### The rival simulation

Each of the nine rivals has a skill from 1.0 to 1.12. The rival's stage time is
`target × (skill + 0.012 × N(0, 1))`:

- `target` is `target_times[stage][fwd|rev][group]` in clear weather. In rain or snow it is
  `target_times_weather[stage][fwd|rev][weather][group]`. Without a measured value it is the
  clear target × `weather_factor[weather][surface]`.
- A rival crashes with a chance of 5% and loses 5 to 25 s. A rival retires (dnf) with a
  chance of 1.2%.
- The random stream is a port of UE's `FRandomStream` and `HashCombine`. The seed comes from
  the career seed, the season, the rally, the stage and the group. Thus a restart does not
  change the rivals' times. A new career adds 7919 to the seed.

### Points and standings

- Points for the rally classification: 25, 18, 15, 12, 10, 8, 6, 4, 2, 1. A dnf in a stage
  is a dnf for the rally, and a dnf gets no points.
- In the stage table, the finishers come first by time, then the dnf rows. If you retire,
  you are last. If your time is the same as a rival's time, the rival is first.
- The standings sort by points, then by the better best finish, then by the lower driver
  number (you are driver 0).

### Old saves

A career from a different `career.json` format restarts its current season at the first
rally (the original's `MigrateCareer`). If the career is still in the first rally and that
rally has the same stages in the new list, the career does not change. The finished
seasons, the unlocks, the best times and the seed stay.

## Ghosts

The ghosts are in `src/game/ghosts.ts`. They read the car and the run, but they do not
change them. They have no collision and no sound, and they cast no shadow.

### The ghost of your best run

- In quick stage and time attack, the game records each run at 15 Hz: the position, the
  rotation, the front-wheel steer and the stage progress.
- A new best time keeps the run as the ghost for that stage, direction, car and weather.
  The next run races it.
- The ghost is a light blue (#7FA8E6) see-through car at 0.4 opacity. Its colours (and
  the rivals' livery colours) go through the same double sRGB decode as every vertex
  colour in the look. With one decode, the ghosts were pale and whitish on bright gravel. It fades near your
  car and near the camera, and 0.6 s after its finish. The setting "ghost of best run"
  switches it off.
- Playback uses Catmull-Rom curves for the position and slerp for the rotation. A jump of
  more than 15 m (a recover) is not smoothed.
- **The HUD delta** is your stage time minus the ghost's time at the same progress. It
  updates five times each second, from 25 m. Green is ahead, red is behind. Under it, the
  HUD shows your best time ("no best time yet" before the first finish).

### Rival ghosts

- Each stage and direction has one reference line: a clean autopilot run from the original
  (`public/data/rival_lines/<stage>_<fwd|rev>.json`). `index.json` tells which car drove
  each line.
- Each rival drives the line on its own clock. The pace changes by up to ±4.5% between
  random nodes every 300 m. Then the game scales the pace, so that the ghost crosses the
  finish on the rival's simulated time.
- A rival that crashed stops at a random point for the crash time. A rival that retired
  stops and fades out.
- Each rival has a lateral slot (±120 cm), plus a 35 cm weave. The slot stays inside the
  road.
- Each ghost is the rival's car (a car of the season in the career, a car of your group in
  quick stage) in a livery tinted with the rival's colour. A name label with a colour dot
  shows over each ghost near the camera.
- **The live position** ("p3 / 10") counts the rivals whose time at your progress is less
  than your time with penalties. It updates five times each second, and a change must hold
  for 0.5 s. At the finish it is the same as the results table.
- **A restart** in quick stage or time attack picks the rivals again (a new best time
  changes the picks). The new ghosts load in the background, and the old ones stay on the
  grid until the new ones are ready.
- **Which rivals.** The career races all nine, with the times of the results. Quick stage
  and time attack give the rivals times from the targets of your car's group and the
  weather (no crashes). With "3", the two nearest rivals that are faster than your best
  time and the nearest slower one race. Without a best time, three from the middle of the
  field race.

### Cost

- All ghosts use one material. Each ghost is one mesh in its rest pose (the wheels do not
  turn), so each ghost is one draw call. The loading curtain builds the shader. Thus no
  shader compiles during a run.
- Measured on the Intel iGPU at 1920×1080, auto quality (alps, best ghost and nine
  rivals): 60 fps held, the same GPU time as without ghosts, +5 draw calls.

### The ghost codec

The codec is in `src/game/ghostCodec.ts`. It is a port of the original's codec, byte for
byte, so the original's reference lines load.

- The samples are in UE units: centimetres and degrees, UE axes.
- Struct of arrays, little-endian. Each channel stores the difference to the sample before
  it:

| Channel | Type | Unit |
|---|---|---|
| position x, y, z | int32 | cm |
| yaw, pitch, roll | int16 | 1/182 degree (65536 for 360°), the values wrap |
| steer | int8 | 0.5 degree (not delta-coded) |
| progress | int32 | dm |

- This is 23 bytes for each sample. Then zlib (the browser's `CompressionStream('deflate')`)
  and base64. If the packed length is the same as `raw_bytes`, the data is not compressed.
- **Storage.** Each best ghost is a `localStorage` key `backroad-rally.ghost.<best-time key>`,
  next to the save. One ghost of a 1:50 stage is about 14–18 kB. The game keeps 60 ghosts at
  most (about 1 MB): when there are more, or when the storage is full, the oldest ghosts go.
- `test/ghostCodec.test.ts` decodes every reference line and encodes it again to the same
  bytes. It also sends a recorded run through zlib and base64 and back.

## Stages

There are six point-to-point stages of about 3 km. You can drive each stage forward or
in reverse. Select them in the stage select, or use `?stage=` and `?dir=reverse`, or N and B
in the game. The game downloads only the stage that you select. A stage is 4.4–5.1 MB:
the terrain, its props and plants, the instance table and the road.

| Stage | Road | Features |
|---|---|---|
| finland | gravel | crest jump, lakeside meadow, wooden bridge and log chicane, yumps |
| japan | tarmac with lines | cherry-blossom avenue, a ladder of four hairpins, river bridge |
| alps | tarmac | five switchbacks, snow poles, a tarn, cows with bells |
| wales | gravel | stone walls, a ford through a stream, the moor, a slate quarry, sheep |
| arizona | gravel, with a cracked-tarmac start | wash dips with four jumps, a one-lane canyon, buttes on the skyline |
| vermont | gravel | a covered bridge over the river, the sugar-maple tunnel, a pond |

- **Fords.** The water slows the car when it is below the wheels' depth and faster than
  8 km/h. The drag is 0.15 × the speed, per second. The car throws spray to the two
  sides, and you hear a splash.
- **Canyon walls.** While the car is in the canyon, the walls between the camera and the
  car dither out. The roof of the covered bridge does the same. It casts no shadow while
  the car is under it.
- **Each stage has its own** ambience and music, location sounds near the animals
  (cowbells, sheep), water colour, and light for each time of day. `?cond=stage` selects
  the stage's own time for each direction.
- **Animals graze.** Cows and sheep (category `animal`, `stage_runtime.json`
  `features.idle`) nod their head down and back up, turn a little and breathe: a 4° nod
  and a 1.5 cm bob, one cycle in 3 to 8 s. The vertex shader moves them (the original
  moved each one on the CPU), so they cost nothing. From the chase camera the movement is
  small, as in the original.
- **Instance table.** The table holds each plant and prop as x, y, z, heading, scale and
  tint. The converter quantizes the values to 16 bits (about 5 cm on a 3 km stage) and
  compresses the table with gzip. The browser's `DecompressionStream` unpacks it at load.
  The converter removes some dense scatter far from the road, as the original did at load
  (the trees on vermont and the cherry trees on japan).

## Keys and gamepad

| Key | Action |
|---|---|
| W / S | Throttle / brake |
| A / D | Steer |
| Space | Handbrake |
| R | Recover (+5 s) |
| P or Esc | Pause, and go on |
| T | Traction assist on or off |
| C | Camera |
| L | Livery |
| Enter | Restart |
| K | Next time of day |
| J | Next weather: clear, rain, snow (the game keeps the choice and loads the stage again) |
| O | Post-processing on or off |
| U | Speed in km/h or mph |
| I | Speed as a number or a dial |
| F3 | The debug panel |
| M | Mute |
| V | The volume panel |
| . and , | Next and previous music track |
| N / Shift+N | Next / previous stage (development) |
| B | The other direction (development) |

A gamepad also works:

| Gamepad | Action |
|---|---|
| Triggers | Throttle and brake |
| Left stick | Steer |
| L1 | Handbrake |
| Y | Recover |
| X | Camera |
| Start | Pause, and go on |

## URL options

Add the options to the page address, for example `?car=pip&cond=night`.

| Option | Effect |
|---|---|
| `?car=<id>` | The car: swift, pip, lama, quint or kaze. Goes directly to the stage. |
| `?livery=<n>` | The livery (0 is the first) |
| `?mode=quick\|attack` | A stage run from the menus: quick stage (half damage) or time attack (no damage). The results offer "choose another stage", and a finish records the best time. |
| `?mode=career` | The career's next stage, from the save |
| `?rivals=<n>` | For development: race n rival ghosts (0 to 9) in any mode, also on a development page |
| `?devghost=1` | For development: race the stage's reference line as the best-run ghost (perf checks) |
| `?autocontinue` | For headless checks: the menus and the results continue by themselves through a career. With it, `?autopilot` and `?timescale` stay on from page to page. |
| `?menu` | Open the menus, also with stage options in the address |
| `?unlockall` | For development: unlock all cars and bonus liveries in the save |
| `?fps=<n>` | Frame-rate limit for one visit (0 = uncapped). Runs with `?autopilot` or `?timescale` are always uncapped. |
| `?stage=<id>` | The stage: finland (the default), japan, alps, wales, arizona or vermont |
| `?dir=reverse` | Run the stage backwards |
| `?stage=test` | The flat handling test bench, not a stage |
| `?draw=near\|medium\|far\|max` | Draw distance for one visit: ×1, ×1.5, ×2 or ×3 the base fade bands. The default is the setting (far). |
| `?cond=morning\|afternoon\|sunset\|night\|fog` | Time of day. The default is afternoon. `?cond=stage` uses the stage's own choice for each direction (finland: sunset forward, afternoon in reverse). |
| `?weather=clear\|rain\|snow\|stage` | The weather. The default is the last choice of the J key, else clear. `?weather=stage` uses the stage's own weather for each direction: alps forward snow, wales forward rain, vermont reverse rain, else clear. |
| `?quality=auto\|high\|medium\|low` | Render quality for one visit. The default is the setting, auto: it measures frame times and selects the tier that holds 60 fps (see [Quality tiers and performance](#quality-tiers-and-performance)). |
| `?scale=0.5..1` | Render scale: the game draws a smaller canvas, and the browser stretches it to the window. This pins the scale, also under auto. |
| `?upscale=fsr` | With a render scale below 1, upscale with FSR 1 in the post chain. This is sharper, but costs more. |
| `?post=0` | No post-processing: the scene goes straight to the screen at the same exposure. P toggles it. |
| `?ao=0`, `?dof=0`, `?bloom=0`, `?msaa=0`, `?cascades=1`, `?hlshadow=0`, `?shadowmap=1024`, `?shadowfar=100` | Switch off or reduce one effect, on top of the quality preset |
| `?hide=tree,grass`, `?lodcuts=50,120,200`, `?lodblend=0.1`, `?shadowrange=180`, `?lookoff=fog,mask,lit` | For development: hide instance categories, move the vegetation detail switches, and switch off shader features to measure their cost |
| `?seamtest` | For development: the background is magenta, and each pixel with nothing drawn on it is pure magenta after the post-processing. `tools/check/seam.mjs` counts these pixels. |
| `?damage=0\|0.5\|1` | Damage level: 1 is full (the default), 0.5 is half, 0 is off. With 0, hits still make sparks and sound. |
| `?startdamage=0.8` | For development: start the first run with damage (smoke from 0.35, fire from 0.7) |
| `?units=kmh\|mph`, `?speedo=number\|dial`, `?hud=80..130` | HUD speed units, speed display and HUD size (%) for this visit. The game does not save them. |
| `?hud=0` | Hide all overlays (for screenshots) |
| `?fx=0` | No effects (to measure their cost) |
| `?crowd=0` | No spectators (to measure their cost) |
| `?audio=0` | No sound |
| `?gputime` | Measure the GPU time for each frame with timer queries (for the check scripts) |
| `?autostart=<rung>` | For checks: start auto quality on this rung of the ladder (0 = high, 5 = low at 55%), not on the remembered or guessed one |
| `?stagesky=sky,r,g,b`, `?sakura=sat,value`, `?idlenod=<deg>` | For development: tune the stage sky fill, the sakura colour and the nod of the grazing animals (see [The look](#the-look)) |
| `?webgl` | Use the WebGL2 renderer, not WebGPU |
| `?autopilot=120` | A robot drives: pure pursuit on the centreline, at 120 km/h maximum. Add `&minturn=0.3`. `&apkeys=1` drives as a good keyboard player (it taps toward the steer that it wants). `&apkeys=2` drives as a heavy-handed player (it holds the key). |
| `?timescale=4` | Run the game four times faster than the clock (for headless checks) |

## The look

The meshes have no textures. They are flat-shaded and use their vertex colours. The
lighting and the colour grade change with the time of day, from
`public/data/conditions.json`.

### Materials

- All materials share one set of uniforms: a colour grade for each surface and
  condition, the night glow and the wind.
- Vegetation sways in the vertex shader. The sway stops beyond 90 m.
- Trees, grass and props fade in with distance. Foliage between the camera and the car
  dithers away, so the car stays visible.
- Both fades are alpha-tested dithers. They are never blended, and the shadows ignore
  them.
- Lakes have a lighter shore colour where the water is shallow.
- The cherry trees on japan get more saturated and darker vertex colours at load
  (saturation ×2, value ×0.82). Their authored colours are pastel. In the original, most
  of each canopy was in a deep magenta shade, and with our lighting they were too pale.

### Lighting

- A sun with three shadow cascades.
- A hemisphere sky light. On arizona in clear weather by day, the sky light is 2.2 times
  stronger and lights from below with a red-brown colour. This copies the bounce light
  from the sunlit canyon rock in the original. Without it, the shade in the canyon was
  about a third as bright as in the original.
- Height fog that follows the car. At sunset the fog glows toward the sun.
- At night, two headlight spots and lit windows.

### Post-processing

The post chain uses the three.js TSL pipeline, on WebGPU and on WebGL2. It has these
steps:

- tilt-shift depth of field, with the focus on the car (no tier has it: with the game's cameras it does not show; `?dof=12` switches it on);
- ambient occlusion;
- bloom;
- colour grade and a filmic tone curve;
- vignette and grain.

On WebGPU, the depth buffer cannot be multisampled and also sampled. Thus, on WebGPU the
scene renders without MSAA, and FXAA makes the edges smooth.

## Weather

The weather is clear, rain or snow. It is a second setting next to the time of day, so
every stage has 15 looks. The values are in `public/data/weather.json`. The code is in
`src/game/weather.ts`.

### Selection

- `?weather=` selects it for one visit. The J key selects the next weather, keeps it in
  the browser (`backroad-rally.run` in `src/settings.ts`) and loads the stage again. The
  stage select (slice 9) will set the same value.
- The intro card shows the weather after the time of day.

### Grip and handling

| | Tarmac | Gravel | Dirt | Grass | Rock |
|---|---|---|---|---|---|
| Rain | × 0.70 | × 0.86 | × 0.80 | × 0.73 | × 0.75 |
| Snow | × 0.45 | × 0.69 | × 0.65 | × 0.64 | × 0.60 |

- The weather grip multiplies the clear-weather friction of the surface under each wheel.
- The handbrake turns the car more: the handbrake yaw help is × 1.8 in rain and × 2.6 in
  snow. In snow, the rear grip with the handbrake on is × 0.85. The countersteer help is
  × 1.1 in rain and × 1.15 in snow.
- **Ice.** In snow, the tarmac has ice patches: 2.5 for each km, 14–30 m long, with grip
  0.30. The ends blend over 3 m. They are not in the first and last 150 m, in a ford or
  on a bridge. The original's random stream places them, so each stage has the same
  patches in each run (japan: 7, alps: 7; the other stages have no tarmac).
- The robot driver drives at √(weather grip) of its speed and looks up to 60 m ÷ grip
  ahead for turns.

### Look

The weather changes the condition's light, fog and grade (`look` in `weather.json`).

- **Rain:** the sun is × 0.1, the fog is × 2 and starts nearer, the colours are less
  saturated. The roads are × 0.5 darker and the ground × 0.78, and both are glossier.
  Puddles lie in the road's dips. 2600 streaks fall around the camera, and splashes come
  up from the ground around the car. The car body is glossier, with small glints.
- **Snow:** faces that point up are white: the cover starts where the normal's up
  component is 0.5 and is full at 0.78, with a 3 m noise on the edge. The road is packed
  snow with two wheel ruts. Lakes and the ford freeze. Grass tufts and flowers are not
  shown. 4400 flakes fall and sway. Ice patches show as blue-grey glossy areas.
- The rain streaks and the flakes are brighter in the car's headlight cone.
- The depth of field is stronger than in clear weather, as in the original.
- The weather code is in the shaders only in rain and snow. Clear weather has no cost from
  it.
- Each weather and time of day has a calibration of the exposure, the sky light and a
  colour tint (`WEATHER_CALIB` in `src/look/look.ts`). It was measured against the
  original's screenshots.

### Effects

The weather's `fx` block replaces parts of `fx.json`:

- Rain: less dust, smaller and darker dust, and darker chips and skid marks. The skid
  marks on gravel and dirt are near-black, as in clear weather (the data converter sets
  this, `tools/convert/data.mjs`).
- Snow: white snow powder from every surface (also tarmac), white chips and flecks, and
  white tyre tracks behind every wheel. They stay for 60 s. The powder is darker on its
  lower side, so that it shows against the snow.
- Frozen fords have no drag, no spray and no splash.

### Sound

- Rain: the rain ambience replaces the stage's ambience, and rain sounds on the car (the
  `weather` volume group, 0.6).
- Snow: the snow wind replaces the ambience. A low-pass filter at 3500 Hz muffles the
  crowd, effects and surface groups.
- In both, the dry tyre roll is quieter (× 0.6 in rain, × 0.35 in snow), and wet, snow and
  slush loops follow the surface under each wheel.

### Handling tests in weather

`npm run test:handling` runs all the tests in clear, rain and snow. Rain and snow use
the pass bands in `testtrack.json` `targets.weather`, and the slower hairpin and power
slide entries of each weather. Add `--weather clear` (or `rain`, `snow`) for one weather.

### Performance in weather

The rain streaks and the snow flakes are one draw each. The vertex shader moves them, so
the CPU does no work for each particle. All quality tiers draw all particles
(`PRECIP_SCALE` in `src/main.ts` can draw fewer). Snow hides the grass and flowers, so it
draws fewer triangles than clear weather.

`tools/check/perf.mjs`, 45 s from the start, frames at a 60 Hz cap. GPU is the
timer-query mean / p95 in ms.

| Stage | Weather | Integrated GPU, 1920×1080, auto | Over 25 ms | Laptop RTX, 3840×1600, high | Over 25 ms |
|---|---|---|---|---|---|
| alps | clear | low, GPU 10.3 / 12.9 | 0 of 2700 | GPU 11.5 / 15.8 | 83 of 2612 |
| alps | rain | low, GPU 10.3 / 12.7 | 1 | GPU 12.0 / 16.7 | 122 of 2573 |
| alps | snow | low, GPU 9.7 / 11.5 | 1 | GPU 10.6 / 15.8 | 42 of 2648 |
| vermont | clear | low, GPU 10.9 / 13.7 | 16 of 2682 | GPU 10.8 / 14.9 | 35 of 2660 |
| vermont | rain | low, GPU 10.9 / 14.1 | 28 of 2671 | GPU 10.9 / 15.2 | 37 of 2658 |
| vermont | snow | low, GPU 10.5 / 13.2 | 10 of 2689 | GPU 9.9 / 13.3 | 4 of 2690 |
| finland | clear | low, GPU 10.5 / 12.3 | 1 | GPU 12.5 / 14.4 | 15 of 2681 |
| finland | rain | low, GPU 10.7 / 12.6 | 1 | GPU 12.4 / 14.6 | 22 of 2673 |
| finland | snow | low, GPU 10.5 / 12.1 | 1 | GPU 12.5 / 14.2 | 15 of 2677 |

The weather adds less than the noise between runs. The alps larch forest stays the
heaviest part at high on the laptop RTX.

## Quality tiers and performance

The quality tiers are in `src/look/quality.ts`:

| Quality | Shadows | AO | DOF | Bloom | Anti-aliasing | Fog | Vegetation |
|---|---|---|---|---|---|---|---|
| high | 2 maps and the car's own, 2048 | half resolution, 16 samples | off | on | MSAA 4× (WebGPU: FXAA) | for each vertex | full detail to 110 m |
| medium | 2 maps and the car's own, 2048 | half resolution, 8 samples | off | on | FXAA | for each vertex | full detail to 70 m |
| low | 1 map and the car's own, 1024 | off | off | off | FXAA | for each pixel, in the post chain | full detail to 50 m, diffuse-only foliage, ground cover to 0.75× the draw distance |

### Vegetation detail

- Trees and shrubs have four levels of detail. The game builds them from the mesh when
  it loads (`src/world/lod.ts`).
- The foliage is made of single-triangle chips. Each lower level keeps an evenly spread
  35%, 10% and 2.5% of the chips. Each kept chip is larger, so the canopy covers the
  same area.
- The levels change with distance through a short dithered cross-fade. They never pop.
- On the two far levels, the trunk and the foliage are one draw.

### Shadows

- The shadows come from separate shadow-only copies of the vegetation on layer 1. Only
  the shadow cameras see layer 1.
- Near the car, the copies have full or reduced detail. Further out, they use the
  coarser levels. Beyond the shadow range there are no copies.
- Tall grass casts no shadow below the high tier.
- The widest world map is drawn every other frame, unless the view has moved far (`LAG` in
  `src/look/shadows.ts`). Its matrix and middle wait with it, so shadows stay in place.
- The ground reads a map only where it counts: no map without sun (rain, fog), the far one only past the near one.

### Fewer uploads, draws and triangles

- Attributes that change use `ON_CHANGE` (`src/look/buffers.ts`), never `DynamicDrawUsage`:
  three uploads those in full for every frame, changed or not.
- Terrain chunks that are all far away are drawn in blocks of 3 × 3. The panorama is drawn
  in 9 sectors, so the ones behind the camera are culled.
- The low tier (`plants.plain` in `quality.ts`) uses simpler reed and stones, one batch for
  each kind of thing on a road tile, and fine soil only close to the car.

### No shaders during the race

- three builds a shader of its own for every `InstancedMesh`, even with a shared material. Things
  that come in many groups use `Copies` (`src/look/instances.ts`), whose groups share one.
- `showEverything` (`src/look/warm.ts`) draws one thing of every look in the last frame behind the
  boot screen, and again after a tier change.
- Rapier's wrapper looked at every collider after each physics step; `createWorld` turns that off.

### Nothing per object that is the same for all

- Global values use `uniform` from `src/look/shared.ts`, not from `three/tsl`: three sends a plain
  uniform again for each object drawn, which made about 570 small uploads per frame.
- `still` (`src/look/still.ts`) keeps three from working out the place of fixed things every frame.
- `steady` (`src/look/steady.ts`) marks the groups of the world. three sends all values of every object again for every
  picture; marked objects get only the shared ones, until their place, an attribute or a texture changes. So a material
  in the world must not have an object-level value of its own that changes (a plain `uniform`, a material colour).
- The soil's texture is written in place (`textureWriter` in `soil.ts`); its worker already makes the half floats.
- The world's two shadow maps are drawn in turns, one per frame.
- `inSight` (`src/world/sight.ts`) leaves out houses, reeds and the bridge behind a hill.

### The cost of dither

A shader that can discard pixels loses the early depth test of the GPU. Thus, trees
that are fully faded in, and away from the see-through zone around the car, use a twin
material that never discards.

### Auto quality

Auto quality is the default (`src/look/autoQuality.ts`). A change of tier compiles the
shaders and the shadow maps again. On an integrated GPU, this stops the game for 0.7 to
1.4 s, also for a tier that the page used before. A change of render scale only resizes
the canvas. Thus auto quality has two phases.

1. **Settling, behind the loading curtain.** The player does not see this phase.
   - Where the last visit on the same GPU, window size and pixel density has settled, the game starts with
     what it found, and does not search again. It is kept for one day in `localStorage`
     (`rallyhawks.autoquality`). Without it, the start is a guess by GPU
     and screen size: a discrete GPU starts high (medium above about 2560 × 1440), an
     integrated GPU starts low (at 70% render scale on a big screen), an Apple M chip medium.
   - It measures 1 s windows. It steps down the ladder (high, medium, low, then low at
     85%, 70% and 55% render scale) when a third of a window is in frames slower than
     20 ms. It also steps down after two "marginal" windows: more than 10% of the time
     in slow frames, or, where the browser has a GPU timer, a GPU time (90th percentile)
     above 75% of the frame interval. The start line is lighter than the stage, so a tier
     that only just holds there does not hold in the forest.
   - It steps up, also to a better tier, after two clean windows with a GPU time (90th
     percentile) below 8.5 ms. It does not return to a rung that failed. Without a GPU
     timer it does not step up.
   - It has settled after two clean windows in sequence without such headroom. If the tier changed, the game
     then draws everything once more (every stage mesh, the effect pools and the ghosts),
     so that no shader compiles during the run.
   - The curtain waits for this, for a maximum of 14 s.
2. **Play, after the curtain starts to lift.** The tier stays the same. Only the render
   scale changes: it steps down (100%, 85%, 70%, 55%) after two bad 3 s windows in
   sequence, and it steps up when the GPU timer shows sufficient headroom for 20 s.
   It never goes back to a scale that failed. Without a GPU timer it tries one step up after 60 s
   without misses, twice at most.
   If two steps down in a row make the frames less than 5% shorter each, pixels are not what takes
   the time: the picture gets them back and the scale stays.

The game applies a new render scale before it draws the frame. The resize clears the
canvas, and the frame is drawn into it at once, so the browser never shows an empty
canvas. Behind the canvas the page is dark (`#1b1916`), not the light colour of the
menus.

The HUD shows the tier, the scale and `(auto)`. `?quality=<tier>` pins the tier.
`?autostart=<rung>` starts auto quality on a given rung (0 = high) for checks.

### Render scale and the GPU

- **Upscaling.** On the low tier the picture is enlarged by FSR 1. A new render scale only resizes
  its targets, nothing is compiled. At full scale the enlarging step only hands the picture on
  (`src/look/upscale.ts`). `?upscale=browser` leaves the enlarging to the browser.

- **Only when pixels are the problem.** Where the GPU timer stays below 70% of the frame
  time, the CPU holds the frame up, and auto quality leaves the render scale alone.
- **Pixel density.** On an integrated GPU, auto quality draws at most 1.5 pixels for each
  CSS pixel. A discrete GPU, or a tier picked with `?quality=`, draws up to 2.
- **No MSAA on the canvas**, except with `?post=0`: the post-processing smooths the edges.

- **Render scale** draws a smaller canvas, and the browser stretches it. This costs
  nothing. An upscale pass at full resolution cost several milliseconds on an
  integrated GPU.
- **The fast GPU.** The renderer asks for `powerPreference: 'high-performance'` for the
  WebGPU adapter and the WebGL2 context. Browsers can ignore it. Desktop Chrome on Linux
  draws with the GPU that it runs on. On a hybrid laptop, that is the integrated GPU.

### Performance on each stage

`tools/check/perf.mjs --stage <id>` drives 45 s from the start, with frames at a 60 Hz
cap. GPU is the timer-query mean / p95 in ms. On an integrated GPU, this value is too low.

| Stage | Integrated GPU, 1920×1080, auto | Over 25 ms | Laptop RTX, 3840×1600, high | Over 25 ms |
|---|---|---|---|---|
| finland | low, GPU 10.5 / 12.4 | 2 of 2696 | GPU 12.3 / 14.3 | 13 of 2688 |
| japan | low, GPU 10.3 / 11.4 | 0 | GPU 10.8 / 12.8 | 0 |
| alps | low, GPU 9.9 / 12.6 | 0 | GPU 11.7 / 15.8 | 85–90 of ~2610 |
| wales | low, GPU 9.4 / 10.7 | 2 | GPU 9.1 / 11.7 | 1 |
| arizona | low, GPU 9.2 / 10.1 | 0 | GPU 8.9 / 11.3 | 0 |
| vermont | low, GPU 10.8 / 13.9 | 24 of 2675 | GPU 11.1 / 14.8 | 33–46 of ~2660 |

The heaviest parts are the larch forest on alps (s 600–1000) and the sugar-maple tunnel
on vermont (s 900–1800). Their dense canopies use 14–16 ms of GPU time. On full-stage
runs, alps dropped 1 frame in total (high), and vermont dropped 7 (integrated GPU).

## Browsers

Tested with `tools/check/browsers.mjs` (the title, then 30 s of a quick
stage on finland with the autopilot, 1600 × 968, 60 fps cap), on a laptop with an Intel
integrated GPU and an RTX 5070 Ti laptop GPU:

| Browser | Backend and GPU | Auto quality | Frame rate | Console errors |
|---|---|---|---|---|
| Chrome, normal start (Wayland) | WebGL2, integrated GPU | low | 60.0 fps, 0 frames over 25 ms | none |
| Chrome with WebGPU switched on | WebGPU gave a software adapter (SwiftShader), so the game uses WebGL2, integrated GPU | low | 60.0 fps | none |
| Chrome on the RTX (X11 client) | WebGPU, discrete GPU | high | 60.0 fps, 0 over 25 ms | none |
| Chrome on the RTX with `?webgl` | WebGL2, discrete GPU | high | 60.0 fps, 0 over 25 ms | none |
| Firefox (Playwright build) | WebGL2 (no WebGPU on Linux), integrated GPU | low | 60.0 fps, 4 over 25 ms | none |

- **Chrome on the RTX** starts as an X11 client with the NVIDIA offload variables:
  `__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia __VK_LAYER_NV_optimus=NVIDIA_only google-chrome-stable --user-data-dir=<a separate profile> --ozone-platform=x11 --use-angle=vulkan --enable-features=Vulkan,VulkanFromANGLE --enable-unsafe-webgpu`.
- **A software WebGPU adapter** (SwiftShader, or an adapter that says it is a fallback)
  ran the game at 2 to 6 fps. The game now uses WebGL2 in that case, which gets the
  hardware.
- **Firefox's frame clock** varies more from frame to frame. Auto quality judges the mean
  of each frame and the one before, so a steady 60 fps does not read as missed frames.
- **Safari** was not tested: it was not available on the test machine. Safari before 18.4
  has no music (Ogg Opus).

## Effects

The effects are in `src/fx/` and `src/world/crowd.ts`. The values are in
`public/data/fx.json`.

### Particle pools

| Pool | Size | Notes |
|---|---|---|
| Dust | 3072 | Also exhaust smoke |
| Puffs | 512 | Kept for rain splashes |
| Spray | 1024 | Water off the wheels (`spray.ts`); 60 % of the bursts on low, 80 % on medium |
| Chips | 1536 | |
| Scraps | 768 | Stalks, needles and leaves |
| Sparks | 384 | |
| Flames | 256 | |

The CPU simulates the particles. Each pool is one instanced draw. Each frame, the live
particles move to the front of their buffers, and only that part goes to the GPU. When
a pool is full, its oldest particle starts again.

### What flies off which ground

- Gravel: dust and stones. Forest floor: crumbs of earth, needles and leaves, no dust. Grass: stalks, and earth where a sliding tyre tears it; a little brown dust only then. Tarmac: smoke while sliding. Out of the ford the wheels drip for a few seconds.
- Nothing of the world is drawn inside the car: `src/look/carSpace.ts` cuts water, plants, ground, stones and particles out of the car's box.

### Spray

- The front wheels throw up a wall of water on each side, up to about 3 m high at full speed. The rear wheels add less.
- Each burst is a painted field of fine drops, drawn out along its flight; every fourth one is mist, which hangs longer.
- Water makes no dust and no chips. Driving in (`splash` event) makes one big burst.

### Dust

- On dry ground every wheel raises a thin veil, and the rear wheels leave a plume that hangs
  behind the car for 3 to 5 s and drifts with the wind. Driving straight raises little, sliding
  and wheelspin raise much, thrown to the side the tyre scrapes.
- Moist ground raises none: the forest floor (`soilEarth`) and everything under trees
  (`woodsAt`). There, dark earth, needles and leaves fly.
- After the ford the wheels are wet: no dust at first, all of it again after 5 s.
- Each surface has its own colour, rate, size and life (`fx.json`, `dust.surfaces`).
- `public/assets/dust.webp` holds eight clouds, modelled as volumes by `tools/convert/puffs.py` with
  their light from six sides. The game turns them, lights them from where the sun stands and lets
  them thin from the rim. They are drawn from far to near.
- The dust leaves the ground behind each tyre. It goes round the car (`Pool.around`), and none
  shows inside the body (`BODY` in `src/fx/materials.ts`).
- Dust closer than 9 m to the camera is thinner, so that it does not hide the car.
- It fades where it meets the ground (0.6 m, from the depth buffer).

### Stones, earth and spray

- Stones fly back from a wheel that slides or spins, blades of grass come off the meadow, and
  drops off the ford. Stones bounce once, then lie flat.
- A landing after 0.3 s or more in the air makes a ring of dust on dry ground.
- A crash makes sparks and a puff of dust.

### Skid marks

- A ring of 6144 quads of 35 cm each.
- A tyre makes marks while it slides sideways, spins or locks, or while the handbrake is
  on.
- The marks stay for 25 s, then fade over 12 s. The shader does the fade from the time
  when each mark started.
- Where marks overlap, they do not get darker: a new mark fails the depth test where an
  earlier mark already lies.

### Breakables and solid objects

- The car drives through roadside bushes, which go away in a burst of leaves.
- The car knocks marker posts over. They tumble and then lie on the ground.
- Breakables use a proximity test and no colliders, as in the original
  (`src/world/breakables.ts`). A restart puts them back.
- Trees, rocks and boulders within 30 m of the road are solid, and stop the car
  (`src/world/colliders.ts`):
  - trees are capsules;
  - rocks are boxes the size of the mesh;
  - boulders are their convex hull.

### Exhaust

- The VAZ has four pipes, two in each flank before the rear wheels (`exhaust_pos_cm` in its car
  file; a fourth value of 1 marks a pipe in the flank, which blows sideways).
- A thin blue-grey haze while the engine idles, and a dark puff when the throttle opens at low
  revs or after a shift. Above 25 km/h the wind tears it apart.
- The exhaust pops on a quick lift at high revs, on hard upshifts and on downshifts. The turbo
  cars also have an anti-lag crackle. Each pop is a tongue of flame, blue at the pipe, yellow
  inside and orange at its torn end, with a glow, two sparks and a little smoke.

### Spectators

- The spectators stand in the stage's crowd groups off the road (182–292 on each stage).
- They hop when the car passes near and fast, and they step away from it.
- They react as a group: cheers, a near miss, a gasp, a groan after a crash near them,
  and applause at the finish.
- As in the original, they have no colliders.

### Events

`src/game/events.ts` is a small typed event bus with these events: `landing`, `impact`,
`backfire`, `splash` and `crowdReaction`. The audio code listens to them. The events
only watch the car, so the autopilot times and the handling tests are the same with or
without them.

### Cost and check

- On an integrated GPU at 1920 × 1080 (low), the effects cost about 0.3 to 0.8 ms of GPU
  time. On a laptop RTX at 3840 × 1600 (high), they cost 0.35 ms. They cost much less
  than 0.1 ms of CPU time for each frame.
- `?fx=0` switches off the effects, and `?crowd=0` the spectators, for measurement.
- `node tools/check/fx.mjs [--scenes straight,slide,landing,crowd,bush,post,crash] [--size 1920x800] [--cond night]`
  drives scenes on finland (WebGL2). With `--webgpu --noshot`, it checks that the
  shaders compile on WebGPU. It saves screenshots, and prints the live particles, the
  skid segments and the events of each scene.

## Damage

The damage code is in `src/game/damage.ts`. The numbers are in
`public/data/damage.json`.

### Hits

- Hits come from the contact impulses of the car body in the physics solver
  (`src/game/contacts.ts`). The code reads them before each 120 Hz step and does not
  change the simulation.
- The size of a hit is the velocity change that it caused (impulse divided by mass), in
  km/h.
- Hits within 0.2 s become one hit, with the size of the largest.
- Contacts with the ground while the car is upright (landings, scrapes) do not count.

### Damage from each hit

Damage = ((km/h − 15) / 85)² × the damage level.

A head-on stop at 60 km/h thus costs about 0.28 at full damage. A total of 1, or one
hit of 110 km/h or more, wrecks the car and ends the run.

### Effects of damage

- Engine torque × (1 − 0.3 × damage), or × 0.15 when the car is wrecked.
- A small steering pull to one side (0.05 × damage^1.5). The first real hit sets the
  side.
- The paint gets dirty, toward a mud colour. Dust on loose ground adds a little too.
- Smoke from the engine from 0.35, darker and thicker as the damage increases. Each
  puff is a little lighter or darker than the next. The smoke is thin while it is over
  the engine, and a light breeze moves it away from the car. Without this, the smoke
  from above was one dark shape over the car.
- Flames from 0.7. They draw after the smoke, so you can see them through it.

### Parts, restart and events

- The game also divides each hit between six parts, by where the hit was on the car:
  front, rear, left, right, engine and suspension. The parts only control the HUD
  warning lights. Every effect uses the total value.
- A restart (Enter) puts the car back as it was at the start of the stage. In the career,
  damage stays between the two stages of a rally (see [Career](#career)).
- Events:
  - `damage { part, amount, total, parts, kmh, terminal, stage }` on each hit that
    causes damage;
  - `finish { dnf, time, reason }` when a run finishes or retires.

## HUD

The HUD is an HTML and CSS overlay, in `src/hud/stageHud.ts`. Its layout comes from
`public/data/hud.json`. Sizes are in units of a screen 1080 pixels tall, scaled by the
shortest side of the window and by the HUD size setting.

| Position | Contents |
|---|---|
| Top right | The stage time, in a panel of fixed width (tabular digits, so the width never changes). Under it: the live position against the rival ghosts ("p3 / 10"), the ghost delta, a +5.0 s pop for each penalty, the penalties until now, and the best time (quick stage and time attack) |
| Left | The stage progress: the start at the bottom, the finish at the top |
| Bottom left | Six damage warning lights (front, rear, engine; left, right, suspension). Off, flashing yellow for a scratch, yellow for damage, flashing red for major damage, red when broken. All red when the car is wrecked. `?damage=0` hides them. |
| Bottom centre | The gear gate: an H pattern with the current gear lit. Reverse is red. |
| Bottom right | The speed, as a number or a dial, in km/h or mph |

### Settings

U, I and F3 change and save the HUD settings. The settings screen has the same rows (see
[Settings](#settings)). The URL options apply to one visit only.

### Check

`node tools/check/hud.mjs [--webgl] [--shots spec.json]` sets the window size, the HUD
settings, the speed and the damage for each shot. It reports each HUD panel that
overlaps another panel or goes outside the window.

## Audio

Sound starts on the first key or click, because browsers keep audio off until then. A
hint tells you this. **M** mutes. **V** opens the volume panel, with a master slider and
one slider for each group, kept in the browser. **.** and **,** skip the music.
`?audio=0` switches off the sound.

### The audio code

The audio code is in `src/audio/` and uses Web Audio.

- **Engine.** Each car has loops at different revs, for on-throttle and off-throttle.
  They crossfade at equal power by a "sound rpm". The sound rpm is higher than the
  simulation's, with a lead, a blip on a downshift, and free revs during wheelspin and
  in the air.
- **Rev limiter.** Its cuts are scheduled on the audio clock.
- **Tyres.** The roll and skid sounds follow the surface under each wheel.
- **Stage sounds.** The stage adds the ambience (the stage's own by day, one night
  sound for all stages), the crowd from the nearest spectators, the wooden-bridge rumble,
  the countdown and the finish. Cowbells and sheep sound from time to time near the
  animals.
- **Event sounds.** Crowd reactions, impacts, landings, ford splashes and backfires come from
  `src/game/events.ts`.
- **Music.** The music streams: the stage's own tracks, and calm night tracks at night.
  It gets slightly quieter at full throttle.
- The audio code only reads the game. The simulation runs the same with or without it.

### The mix

Final volume = level × 10^(dB/20) × group × user.

- The groups and the curves come from `public/audio/mix.json`.
- One measured calibration is added: `CALIBRATION_DB` in `src/audio/mix.ts`.
- The targets are levels relative to the engine at full throttle. The music is about
  4 dB below it. The targets are measured, not set by ear.

### Audio conversion

`node tools/convert/audio.mjs [--no-music]` writes `public/audio/`:

- every effect, engine and interface sound as Ogg Opus, plus an AAC copy for browsers
  without Opus (decoded at load);
- the music (menu, night and the tracks of each stage, about 69 MB), as Opus only
  (streamed, one track at a time);
- `manifest.json` and `mix.json`.

The converter pads each loop with its own wrap-around, so the codec cannot put a click
at the seam. It removes all tags.

### Audio checks

- `node tools/check/audio.mjs --loops` checks the seam of each loop after an encode and
  decode.
- `npm run build && node tools/check/audio.mjs [--cars swift,pip] [--secs 40] [--jump-at 32] [--out dir]`
  records a headless autopilot run for each car through measurement taps. It serves
  `dist/` itself on port 4183. It saves `<car>.wav`, and prints:
  - the loudness of each group against the targets;
  - the cuts and the rate of the rev limiter;
  - any clicks.

## Handling tests

`npm run test:handling` drives every car through the scripted manoeuvres in
`public/data/testtrack.json`, and checks each result against its pass band. The
manoeuvres are acceleration, the R40 circle, brakes, coast-down, key taps, flicks,
handbrake turns, hairpins, power slides, light steering at high speed and lane changes.

| Option | Effect |
|---|---|
| `--cars swift,pip` | Only these cars |
| `--kinds corner,brake` | Only these manoeuvres |
| `--surfaces gravel` | Only this surface |
| `--quiet` | Show only failures |
| `--ue <file>` | Print the original game's result for the same job under each line |
| `--trace` | Print the state of the car ten times each second |

`npx tsx tools/test/probe.ts <car> <throttle> <steer> <seconds>` prints the state of the
car for a fixed input.

### The pedals and the traction assists

The pedals work like the vehicle physics of the original:

- Throttle and brake move toward the key or trigger value at a limited rate. They reach
  full in about 0.17 s and release in 0.1 s.
- The engine gets the throttle squared, so a slide at part throttle loses speed.

Traction control and the power-slide assist react to wheelspin only when the drive is
more than the tyre can transmit. They do not react to the small slip that a tyre always
has while it pulls.

## Asset conversion

The game's data, meshes and audio come from an earlier version of the game in another
engine. That version is not in this repository. Give its location to the converters
with `--ue <path>` or `BR_UE_ROOT`. The converted output is committed, so a build of the
site does not need it.

| Script | Output |
|---|---|
| `node tools/convert/data.mjs` | `public/data/`: the game data as JSON, in engine units. `src/ue.ts` converts them at load. |
| `blender -b -P tools/blender/export_car_glb.py -- --car all` | `public/assets/cars/<id>.glb` (Blender 5.2) |
| `node tools/convert/stage.mjs <id>` | `public/data/stages/<id>.json` (road, variants, tiles, fords, water) and `.bin` (the instance table, quantized and compressed with gzip). It prints the environment meshes that the stage needs. |
| `blender -b <source>/Art/Source/Stages/<id>.blend -P tools/blender/export_stage_glb.py -- --stage <id>` | `public/assets/stages/<id>.glb`: terrain tiles, backdrop and bridges. The material names are the surfaces. |
| `blender -b -P tools/blender/export_env_glb.py -- --meshes <list> --name <id>` | `public/assets/env/env_<id>.glb`: the stage's vegetation and props, one node for each mesh |
| `node tools/convert/glb.mjs <in.glb> [out.glb]` | Compresses a GLB for the web: removes the flat normals (but keeps them on foliage, where the canopy normals shape the shading), welds, quantizes, and applies meshopt |
| `node tools/convert/fonts.mjs` | `public/fonts/`: the HUD's Inter faces (regular, semibold) as WOFF2, with their licence. It needs `woff2_compress`. |

The Blender scripts open the source files as read-only and never save them.

The converter quantizes each terrain tile on its own grid. Thus the two copies of a
vertex on the edge between two tiles can be up to 2 cm apart, and the background shows
through a crack: a thin light line along the tile edge (also down the centre of a road
that follows a tile edge). The game closes these cracks when it loads a stage
(`src/world/seams.ts`). It moves the tiles into world coordinates, and gives each copy of
an edge vertex the value of the first copy. It does this to the drawn meshes after it
makes the colliders, so the physics does not change. This takes about 35 ms.
`test/stageSeams.test.ts` and `tools/check/seam.mjs` find such cracks.

## Checks in a browser

### Set up

1. Build the site.
2. Serve `dist/` under `/backroad-rally/` with `node tools/check/serve.mjs [--port 4173] [--dir dist]`.
   It works like GitHub Pages: gzip for text files only, `Cache-Control: max-age=600`,
   ETags and byte ranges. (Any static server works for most checks, but load times and
   caching are only correct with this one.)

The check scripts use headless Chrome through playwright-core:

- If Chrome is in a different location, set `CHROME_PATH`.
- On Linux, set `CHROME_ARGS="--use-gl=angle --use-angle=gl-egl --ignore-gpu-blocklist"`
  and use `--webgl`. This gets the GPU, not software rendering.
- Headless Chrome cannot take screenshots of WebGPU.

### The scripts

- `node tools/check/shot.mjs [--webgl] [--size 1920x800] [--params "car=pip"] [--at <s>[,lateral]] [--still]`
  saves screenshots at rest and while the car moves. `--at` first puts the car on the
  road at progress `s` metres.
- `node tools/check/look.mjs [--webgl] [--conds morning,sunset] [--spots start:62,crest:759] [--sizes 1200x675,3840x1600] [--perf 5]`
  puts the car on the road at fixed spots, at 25 km/h. It saves a screenshot for
  each condition, spot and size, with the HUD hidden. `--perf` holds each spot and
  prints frame times. Add `--params gputime` for the GPU time.
- `node tools/check/stages.mjs [--webgl] [--stages japan,wales] [--dirs fwd,rev] [--conds morning,night,stage] [--weathers clear,rain,snow] [--headed]`
  loads each stage for each direction and time of day. It reports console errors, load
  and build times, instances, colliders, fords, bridges and canyon zones. It saves a
  screenshot at the start. `--headed` opens a normal window, for WebGPU.
- `node tools/check/stage.mjs [--webgl] [--stage japan] [--cars swift,pip] [--dirs fwd,rev] [--kmh 120] [--cond night] [--params "quality=medium"]`
  runs the full stage with the autopilot, four times faster than real time. It prints
  the time for each car and direction, the resets, the spins and the surfaces under the
  wheels. With `--perf --size 3840x1600 --seconds 60`, it runs at real time and prints
  frame times, draw calls, visible instances and the cost of the instance update.
- `node tools/check/flow.mjs [--size 1920x1080] [--input keys|pad|mouse] [--webgpu] [--noshot] [--headed]`
  walks the game: title, garage (also a locked car), stage select (also a backdrop change),
  the loading card, the stage, pause, the three settings pages, the results, back to the
  stage select and the title. It saves a screenshot of each screen, checks that the clock
  stops during the pause, and prints the console errors. `--input pad` uses a simulated
  gamepad. With `--webgpu --noshot` it walks on WebGPU in headless Chrome.
- `node tools/check/ghosts.mjs [--params "mode=quick&stage=finland&car=swift&rivals=9&devghost=1"] [--at 4,10,25] [--results] [--again] [--career] [--webgpu] [--noshot] [--timescale 4]`
  drives a stage with the autopilot and the ghosts. At each clock time it saves a
  screenshot and prints the live position, the delta and the opacity of each ghost. It
  also prints the shader count at the curtain and at the end. `--again` loads the page
  again after the finish, so the stored best ghost races. `--career` puts a new career in
  the save first.
- `node tools/check/career.mjs [--timescale 4] [--seasons 1] [--webgpu] [--noshot]`
  plays a full career season with the autopilot, from a new browser profile. It prints
  each stage time, the rally tables, the standings, the unlocks and the save, and saves a
  screenshot of each screen.
- `node tools/check/rock.mjs [--webgl] [--car swift] [--kmh 40] [--meshes SM_Rock_B,SM_Boulder_A]`
  drives into the largest roadside rocks of each type at 40 km/h. It checks that the car
  stops at each rock, does not fly up, and can reverse away. It saves a screenshot at
  each rock.
- `node tools/check/flash.mjs [--params "stage=finland&autopilot=120&fps=60"] [--seconds 25] [--size 1600x1000] [--rtx] [--webgpu]`
  opens a headed Chrome at the size of the screen and records two things: the page's own
  frames (and each change of canvas size), and the frames that the browser composited (a
  screencast). It prints the auto quality changes, the shaders built after the curtain,
  the frame gaps over 50 ms after the curtain, and each "blank" frame (more than 60% of
  the pixels in the page background). `--rtx` starts Chrome on the NVIDIA GPU (see
  [Browsers](#browsers)).
- `node tools/check/transitions.mjs [--career] [--net 20] [--shots] [--headed] [--webgpu]`
  measures each wait between screens: the first load, a car change in the garage,
  another location and another weather in the stage select, the start of a stage,
  restart, quit to the menu and (`--career`) the career's next stage. For each wait it
  prints the time from the key press until the scene shows, the time with the loading
  indicator on screen, the time with a blank screen (only the curtain colour) and what
  shows, phase by phase. `--net` sets a home connection (Mbit/s). `--shots` saves a
  screenshot of each wait while the indicator shows. Note: the CDP screencast does not
  show the movement of a compositor animation while the main thread is busy. To see the
  real movement, capture the desktop (`grim` on Hyprland).
- `node tools/check/load.mjs [--mbit 20] [--latency 20] [--stage wales] [--menu-wait 0] [--again]`
  measures a load on a home connection: a cold cache and a throttled network. It gives
  the time to the title, to the stage and to the countdown, the bytes and requests, the
  biggest downloads and any file fetched twice. `--again` does the same visit once more
  (a returning player).
- `node tools/check/cachebust.mjs [--file data/fx.json]` builds twice, the second time
  with one changed file, and checks that only that file gets a new URL.
- `node tools/check/browsers.mjs --browser chrome|chrome-webgpu|chrome-rtx|chrome-rtx-webgl|firefox`
  opens the title and drives a quick stage in one browser setup. It prints the backend,
  the GPU, the auto tier, the frame rate and the console errors.
- `node tools/check/playthrough.mjs [--stage wales]` does the run actions on one quick
  stage: the countdown, driving, recover, restart (the rival ghosts must stay), pause and
  resume, and a DNF with its results.
- `node tools/check/seam.mjs [--quality low,medium,high] [--size 3840x1600] [--yaws 12] [--menu 0] [--stages finland,japan] [--dirs fwd,rev] [--cond night] [--weather rain] [--webgpu] [--headed] [--dpr 1.6] [--look]`
  finds cracks in the ground. It opens the pages with `?seamtest`. In the menus, it turns
  the orbit camera around the car in steps (title view, then garage view). On each stage
  it takes frames while the autopilot drives. For each frame, it counts the magenta
  pixels in thin lines and specks (cracks). Large areas of magenta are open sky between
  the trees, and the script does not count them. It saves the worst frames with a mask
  (cracks white, sky grey). The result must be zero cracks. A crack that is thinner than a
  pixel and that MSAA blends with the road does not count, so also look at the saved
  frames. `--look` takes the same frames without `?seamtest`, for screenshots. `--webgpu`
  needs `--headed`: in headless Chrome the WebGPU frames are blank.
- `node tools/check/perf.mjs [--gpu igpu|dgpu] [--sizes 1920x1080,3840x1600] [--seconds 45] [--configs "quality=auto;quality=low"]`
  drives the stage with the autopilot at real time. For each configuration, it prints
  these values:
  - the renderer string and the tier that auto selected;
  - the frame times (mean, p99, maximum, frames over 25 ms);
  - the GPU timer and the CPU costs.
  - `--gpu dgpu` sets the NVIDIA offload variables on a hybrid laptop.
  - `--spots 759,1500` parks the car at fixed road positions, so every configuration
    has the same views.
  - `--uncapped` switches off vsync. This gives the true GPU cost for a comparison of
    configurations.
  - `--headed` measures in a normal fullscreen browser window on the desktop. The
    fullscreen uses the Hyprland dispatcher.

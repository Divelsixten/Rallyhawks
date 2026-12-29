# Art Direction: Stylized Warm Diorama

Visual target for Rallyhawks: **Art of Rally × It Was Dry Yesterday**, with dense wind-swept grass inspired by Windillion.

## 1. Materials & Surfaces
- Keep world and prop materials **matte to semi-matte** (high roughness, no plastic shine).
- Prefer clean, cohesive surface tones over noisy high-frequency textures so all GLB assets share one visual language.
- Road surfaces (asphalt, gravel, dirt, snow) stay weathered and low-contrast so the car and road edge read clearly at speed.

## 2. Color Palette
- Use a **warm, muted, natural palette** per stage (straw gold, olive, deep pine green, slate gray, weathered asphalt).
- Avoid saturated neon or toy-like arcade greens.
- Unify all assets through shared stage lighting and subtle filmic color grading in `src/look/post.ts`.

## 3. Lighting & Atmosphere
- Favor **low-angle warm sunlight** with cool-tinted shadows to give terrain and grass strong sculptural depth.
- Use gentle distance/height fog (`src/look/fog.ts`) to separate foreground, midground, and distant hills.

## 4. Dense Wind-Swept Grass
- Use instanced WebGPU grass with a TSL wind-wave shader as the primary living texture of the landscape.
- Blend grass base color with the underlying terrain color so blades grow seamlessly out of the ground.
- Catch warm rim/grazing sunlight on grass tips; keep wind math per-clump for performance.
- Grass is a closed surface, not single blades: three nested layers (`src/world/grass.ts`) carry it to about 300 m, then the terrain takes over the same canopy colour (`canopyTone` in `src/world/meadow.ts`).
- Pale feather-grass plumes (Stipa) stand in drifts and carry the light of the gusts.

## 5. Cars & UI
- Cars use matte/semi-matte rally liveries with grounded contact shadows and subtle wear/dirt.
- Keep menus and HUD **calm and Swiss-editorial**: clean geometric sans-serif, off-white/charcoal base, high contrast, and a single rally-yellow accent.

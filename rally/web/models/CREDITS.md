# Asset credits (rally)

## Trees, grass, soil

`trees.glb`, `grass.glb`, `../textures/tree_atlas.png`, `../textures/grass_clumps.png`, `../textures/soil_albedo.jpg`
and `../textures/soil_normal.jpg` are derived from:

- **"Low Poly Tree Scene Free"** by **Nicholas-3D** (@Nicholas01 on Sketchfab)
- https://sketchfab.com/3d-models/low-poly-tree-scene-free-89daa5e21f0d4f08a59dba0d566e88bd
- Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Changes: the trees were split into separate models, decimated and re-packed, their bark and leaf textures baked
into one atlas, the grass clumps and soil textures cropped and resized.

## Made for this project

`../textures/gravel_albedo.jpg` and `../textures/gravel_normal.jpg` are generated (Voronoi stones over noise), not
taken from anywhere.

## Not in the repository

`rally_car.glb` is not committed: the model it was converted from came without a licence. Without it the viewer
draws a simple box car (`car_model.js` falls back by itself).

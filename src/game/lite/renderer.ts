/**
 * The hike's renderer on Babylon Lite: the terrain, the forest's trees near
 * and far, the ground clutter, the blade grass, the duff and the cliffs under the
 * atmosphere and the sky's dome, the valley mist banks and the motes in the air
 * and the ground cloud marched through it, the rain with its drips, its
 * splashes and the cover it falls under, and in that world the other
 * hikers' bodies, the Hollows' eyes and their figures' shadows, the dropped cap, the animals, the
 * lakes' water with the reeds and the lilies that grow in it and the
 * insects over it, and the sea with its swell, its wind waves, its white
 * water, its swash, its lip's curl and its spray, lit by
 * the sun, the sky's fill and the sky's capture as the image-based light for
 * the hour and the weather, by the local player's headlamp and by the lamps
 * the other hikers wear, seen from the player's eye or the free camera. It
 * answers the whole of `Renderer` (`renderer.ts`), and what it does not draw
 * yet it answers as nothing (`notDrawn.ts` has the list).
 *
 * What it draws with is the game's own, computed with no engine: the
 * terrain's uniforms, tables, layers and vertex data, the forest's, the
 * clutter's and the grass's instance lists and their materials' uniforms,
 * the air's uniforms, the sky's, the lights and the lens. This module is
 * where those meet Lite: an engine, a scene, a camera, three lights, the
 * sky's dome (`skyDome.ts`) and its capture as the scene's environment
 * (`skyCapture.ts`), the terrain's two materials and their meshes,
 * the forest's buckets (`forestMeshes.ts`), the
 * clutter's (`clutterMeshes.ts`) and the cliffs' (`cliffMeshes.ts`), which
 * land as their models do, the grass's and the duff's
 * (`bladeMeshes.ts`, `duffMeshes.ts`), on the tiers that draw them, the
 * chunk props' boxes (`propMeshes.ts`) or, in a world with no forest, a
 * hand-authored level's brushes (`brushMeshes.ts`), the mist banks (`mistMeshes.ts`), the
 * motes (`motes.ts`) and the rain (`rain.ts`, `rainSplash.ts`, under the
 * cover map of `rainMap.ts`), the hikers' bodies and the Hollows' eyes
 * (`entityMeshes.ts`), the lamps the other hikers wear (`wornLamps.ts`), the
 * dropped cap (`capMesh.ts`), the animals (`wildlifeMeshes.ts`), the
 * lakes' water (`lakeMeshes.ts`), their plants (`waterPlantMeshes.ts`) and
 * their life (`waterLifeMeshes.ts`), and the sea (`seaMeshes.ts`, with the
 * wind sea's cascades of `seaFft.ts`, the lip's curl of `lipMeshes.ts` and
 * the spray of `surfSpray.ts`), over the bed's square the two waters share
 * (`waterBed.ts`), and the scenery a hike places once (`sceneryMeshes.ts`).
 *
 * **The engine is Lite's own, made from the canvas, and making it takes
 * time**: a device is asked for, the ground's images are decoded, the scene
 * is registered. So the renderer is handed back at once and stands empty
 * until that is done: `sync` places the camera and keeps the lights' and the
 * air's numbers, `drawFrame` draws nothing, and `skyReady` and `whenReady`
 * resolve only once it stands, so no start draws a frame before it. A
 * renderer that cannot be made (no WebGPU device, a shader refused) says so
 * in the console and stays empty: those waits resolve all the same, and
 * `whenMade` says which it was, for whoever must not take an empty
 * renderer's frames for the world's (the tier check, `probeScene.ts`).
 *
 * **A lost device is the hike's to answer** (`engineWatch.ts`): the renderer
 * says the loss, tells whoever watches it (`ownWatch`, which the hike's
 * ladders put on once a renderer stands) and draws nothing more; the hike
 * covers play and builds a new renderer on a new engine and a fresh canvas,
 * as it does for any engine that fails under it (`answerFailures`). Lite's
 * own recovery in place is not used. A GPU error nobody caught is said in
 * the console, the first few of them, and is not answered by a rebuild.
 *
 * **What the device says went wrong is told to the hike** (`gpuFaults.ts`,
 * as `gpuFaults`): each GPU error, one nobody caught or one an error scope
 * handed back, and a loss the renderer did not ask for, with what the
 * renderer knows of itself when asked: its tier, the frames it has drawn
 * and how long it has stood, whether a scene or an ending has the frame,
 * the weather, the lakes and the sea in view, what its device holds
 * (`deviceHeld.ts`, counted only for a hike that sends it on), and the
 * picture read small in the task of a frame it has just drawn. Its own
 * letting go destroys the device too and is told to no one. A frame with
 * no error does none of it: one count of frames drawn is all a frame adds.
 *
 * **The device can outlive the renderer, once** (`keptDevice.ts`): where the
 * game asked to keep for the next session, the renderer lets its engine go
 * and hands the device, its shared model maps and Lite's PBR pipeline cache
 * to the next session's first renderer at the same tier, which makes its
 * engine on it (`usesKeptDevice`). A renderer handed its device destroys it.
 *
 * **What the game hears of shaders is told in WebGPU's terms.** A
 * shader's compile is no event in WGSL: a module is handed to the device,
 * which compiles it when a pipeline first needs it, and a pipeline made the
 * synchronous way holds the frame that asked. So `onShaderCompiled` tells
 * of each frame that asked the device for a shader module or a pipeline
 * (`deviceMakes.ts`, counted at the device's own calls), which is what the
 * hike voids when it judges the frame rate.
 *
 * **A hike loads with its pipelines made off the page's thread.** A
 * pipeline made the synchronous way holds the browser's GPU thread while it
 * compiles, and that thread presents the intro's film, which stands still
 * meanwhile on a first visit, when no cache holds the shaders. So the hike's
 * own pass asks for its pipelines with `createRenderPipelineAsync`, the PBR
 * and the shader materials' alike, whenever a material joins
 * (`enableAsyncPbrPipelines`, `enableAsyncShaderMaterialPipelines`), a mesh
 * joining the pass on the frame after its pipeline is ready, under the
 * film, whose frames no one sees; and a frame asks for a few at most
 * (`LOAD_PIPELINE_ASKS_PER_FRAME`, or fewer a frame of more frames where the
 * film's own frames pace the load, `loadPace.ts`). The passes whose pictures are kept (a
 * far tree's bake, the rain's cover map, the shore's panorama, the haunt's
 * mask) ask for theirs the same way and draw whole or not at all
 * (`drawWhole`): each is drawn, or asked for again, once its pipelines are
 * in, so no kept picture is short of a mesh. The world is in only once a frame
 * has been drawn that asked for nothing and no pipeline is compiling
 * (`drawnSettle.ts`), so the first frame a player sees is whole. From the
 * world's coming in on (`whenReady`) every pass makes its pipelines at once
 * again (`syncPipelines` on the scene), so what joins a hike under way (a
 * hiker, the car, a Hollow, a lamp that builds the scene again) is drawn
 * from the frame it joins. Nothing of a shader is kept
 * past the renderer: the device goes with it. In the measurement mode `gpuTime`
 * reads the GPU's own time for the frame and for each of its tasks from
 * Lite's timers (`gpuTimeReadout.ts`), as `window.__gpuTime()` and the
 * corner's line; outside it no timestamp is written.
 *
 * **The frame is sized by the game's rule, not by the display**
 * (`frameSize.ts`): the canvas's box in CSS pixels over the tier's scaling,
 * the display's pixel ratio unread, and
 * kept through a zoom made while the hike runs. Where a paint pass draws,
 * the render scale steps the frame down while the page's frames are slow
 * and back up when they have room (`renderScale.ts`), never in the
 * measurement mode. The surface is sized before anything is made for it,
 * and again by the frame drawn after the box, the ratio or the scale has
 * moved: Lite then makes the frame's own targets again at the new size,
 * and nothing else.
 *
 * **The world changes under the game's scheduler** (`syncJobs.ts`): a
 * rebuild a crossing starts
 * (the rings, the patches, the forest's lists, the ground cover's) is a job
 * a shell begins in its `update`, and `sync` runs the frame's share of them
 * once every shell has seen the view, the terrain's first, in the order the
 * game's shells are handed it. A job's last slice shows its result whole.
 *
 * **What a frame hands to the GPU is counted, and the streamed part of it
 * bounded** (`frameUploads.ts`): every shell says what it hands to Lite,
 * a job's hand-over waits for a frame whose budget has room for it, and
 * the frame's record is closed once its jobs have run. In the measurement
 * mode the record of the last frame is read out as
 * `window.__frameUploads()`, beside the jobs' `window.__syncJobs()`, whose record also says what was
 * built at once that frame, outside every budget, by owner, how each crossing was judged, and how
 * long each owner's picture has owed a rebuild (`SyncJobs.watch`, `syncJobsRecord`).
 *
 * **What every material reads alike is one block** (`frameBlock.ts`): the
 * air, the wet line and the weather, the wind and the players, the eye and
 * the frame's height, and the terrain's record are written once a frame to
 * one uniform buffer every material's plugins name, and the buffer is sent
 * the run of its words that moved: nothing on a frame none did. A material's own
 * uniforms are written when it is made, and again only when its own values
 * change: the terrain's two when the weather moves the ground's colour.
 *
 * **The sky is drawn again as the light moves**: the dome's uniforms, and its
 * table where the sun's altitude has moved, are written for each new sky
 * state the light makes (an hour or a weather set, each frame of a fade),
 * and the six faces of its capture drawn in the same frame, before the
 * frame's own draws read them, as the game's probe is drawn again
 * (`skyProbeParams.ts`); at no other frame.
 *
 * **The see-through draws follow the opaque ones and the sky**, in the
 * places `drawOrder.ts` names for them. The motes and the mist banks are
 * handed the weather, the hour, the wind and the clock as the game's are,
 * once the sky has its first slices; what a frame writes for them is theirs
 * to decide (`mistMeshes.ts`: nothing where no bank has moved; `motes.ts`:
 * the clock while a mote is shown).
 *
 * **The ground cloud is marched once a pixel by the post chain** on the
 * tiers the game marches it on (none on low), in the far softening's pass,
 * as the game's chain marches it; a material's air marches it only on a tier
 * that has the cloud and no chain, and no other material binds its map. Its
 * density is the game's: the night's under the haunt and the chase's cast by
 * how far the mist has come in, or the level the console holds it at
 * (`setMist`, which says what is drawn). The ground it rests on is a map
 * round the eye, built again at once when the eye has left the last one's
 * middle, as the game builds it, and counted with the streamed world.
 *
 * **The rain is drawn while it falls, and costs nothing while it does
 * not.** The streaks and the drips are one draw and the splashes another,
 * last of the see-through draws, each hidden while it shows nothing; what a
 * frame writes for them is their materials' uniforms, once each, while a
 * drop or a ring is shown. On the tiers with a cover map (none on low) the
 * map is a pass of the frame's own, drawn before it and only on a frame
 * that wants it: the map has moved a step with the player, or the camera in
 * freecam, since it was last drawn, and a drop or a ring reads it. The
 * canopy's water is the rain's own count, stepped every frame, and the
 * canopy over the lens is read from the forest's field (`lensCanopy.ts`),
 * for whoever hears the drips by them.
 *
 * **The hikers, the Hollows and the animals are instances.** Where each
 * hiker and each Hollow stands, and how, is the game's own for the frame
 * (`entityPoses.ts`), stepped by the page's frame as the game steps it, and
 * the wildlife is the game's own too (`wildlifeScene.ts`), handed the
 * simulation's tick, the players' places and the director's view as the
 * game hands them (`side.wildlife.ts`): the animals are where and when the
 * game puts them, with the same events for whoever voices them. A skinned
 * model is baked once and every body of it is an instance of one draw a
 * primitive (`skinnedModels.ts`), all read by one clock, which is run every
 * frame and sent only on a frame that shows a skinned body: a ranger worn,
 * a pair of eyes come, a ground animal in its disc. A part that shows
 * nothing draws nothing and writes nothing: no other hiker, no ranger
 * fetched and no light made; no bird of a model in the air, its mesh
 * hidden. The local hiker's own body is drawn only in a scene's shot,
 * where the camera stands elsewhere, from the shot's first frame to its
 * last (`shotBodies.ts`): in a hike the camera is its eyes.
 *
 * **A lamp's light is made for a hiker, not for a seat** (`wornLamps.ts`):
 * the scene holds the lens's lamp, the sun, the fill and a spot light for
 * each other hiker there has been at once, made before the scene is
 * registered for those already there, so a hike alone lights with three.
 *
 * **A lake's water is one blended draw, last of the see-through ones**, and
 * none while no view holds its lake (`lakeMeshes.ts`). It is the game's
 * blended water (`lakePlugin.ts`, `waterWgsl.ts`): the depth of the bed
 * under each pixel from a square of heights that follows the world's
 * centre, the ripples and the rain's rings on its normal, the skin on a
 * murky lake, and where it is glass the forest's shade under the lake's
 * skyline in place of the sky's reflection, by the lake's calm at the hour
 * and under the weather's name (`setWeatherName`, through its fade). What
 * every lake reads alike rides in the frame's block; a lake's own buffer is
 * written when its calm, its shade or the bed's square moves. On the tiers
 * with a cover map the surface stands in it as open water, by the map's
 * own word while its square reaches the lake. A murky lake's
 * reeds, cattails and lilies are five instanced draws, placed once, each
 * shown while the view holds a cell of its plants (`waterPlantMeshes.ts`).
 *
 * **On the tier with a shore panorama a lake's glass reflects its shore
 * under the skyline** (`lakePanorama.ts`): the ground as one flat lit
 * colour, the far forest's billboards, the cliffs' far ring, the props and
 * the lake's plants (by the pass's own word, whatever the frame's view
 * holds of them), seen from the lake's centre in sixteen sectors, one a
 * frame, each a pass of its own drawn before the frame's, straight into
 * its column of one picture the water reads. A capture is asked for under
 * each new sky state and when something it draws lands late, as the game
 * asks, and runs only on frames whose view holds the lake's glass: with
 * no lake in view there is no pass and no write.
 *
 * **On the tier with a mirror a lake's glass reflects its shore in it**
 * (`lakeMirror.ts`): the shore as the player would see it in the lake's
 * plane, drawn before the frame into a picture of half its size through
 * the player's camera mirrored in the water, its near plane the water's,
 * on the first frame the pass is armed and every third after, and armed
 * only while the view holds the served lake's glass, the eye over it and
 * within reach. The lake reads the picture by the view it was last drawn
 * through, smeared by the eye's travel over the frames it is held, and
 * shows the sky's sheen alone while the mirror is not armed. The ground,
 * the forest's billboards and the buckets of its trees' coarsest level
 * (from when its bakes have settled), the cliffs' far ring, the props and
 * the lake's plants stand in it.
 *
 * **A lake's life is the game's, stepped for the lakes within the camera's
 * reach** (`waterLifeMeshes.ts`, over `waterLifeScene.ts`): the midges one
 * draw for every swarm, its frame one buffer written while the view holds
 * a swarm in sight; the dragonflies a draw a kind with a unit in view,
 * their matrices sent when one moved; the frogs heard. Out of view neither
 * draws nor writes. Last of the see-through draws. The life
 * heard is the nearest lake's, and silent on a frame that stepped none.
 *
 * **The sea is one blended draw, before the lakes', and none while no view
 * holds water** (`seaMeshes.ts`). Its seven rings round the world's centre
 * are one lattice made once, placed by the vertex stage from where each
 * ring and its hole stand, which ride in the frame's block; a ring that
 * moves sends the depths under its vertices and nothing else. It is the
 * game's blended sea (`seaPlugin.ts`, `seaWgsl.ts`): the swell summed at
 * each vertex from the game's tables and moving it, the swash's sheet up the
 * cove's face, the water's edge on the bed and on the cove's profile, the
 * swell's normal under the ripple bump that draws the wind sea on the tier
 * with no field of it, the rain's rings, the white water through its lace,
 * the whitecaps and the plunging lip. What moves it every frame (the
 * swell's phases, the wind sea's numbers as the sea follows its wind, the
 * clock) is the frame's; the swash's table is sent on a frame that shows
 * the sea. Its edge is stepped every frame, shown or not
 * (`seaEdge.ts`): the wet ground on the cove reads the swash's table, a
 * copy in the frame's block that is packed on the frames that show the sea
 * and on no other, and the surf is heard by it (`surfSound`, `hasSea`).
 * On the tiers above low
 * the wind sea is a field, moving the vertices and tilting the normal, and
 * the sea stands in the rain's cover map as open water at rest, by the
 * map's own word while its square reaches the sea's water. The field is the
 * loop the game bakes in a worker, its 64 frames sent once when the bake
 * lands, on the tier that bakes one.
 *
 * **On the tier that computes its wind sea each frame the field is the
 * game's FFT on Lite's compute** (`seaFft.ts`): three cascades, four
 * dispatches in one compute pass before the frame's draws, on a frame
 * whose view holds the sea and on no other; the spectrum's amplitudes go
 * up when the sea's wind has moved by a step. Which field is drawn is the
 * game's rule (`windSeaField.ts`): the cascades once they run, the baked
 * loop where they fail or are still compiling past their deadline. With
 * the cascades the plunging lip is the swept curl (`lipMeshes.ts`): a strip
 * over the cove's face, after the sea among the see-through draws, drawn
 * and sent its crests only while a crest is in mid-plunge and the view
 * holds the face. And the plunges throw the surf's spray
 * (`surfSpray.ts`): one instanced draw after the water, hidden while no
 * burst is alive.
 *
 * **On the tier that reads through its water the surface is opaque over the
 * frame the opaque draws left** (`waterBehind.ts`): the scene's pass is
 * broken before the sea, its lip's curl and the lakes' surfaces
 * (`postChain.ts`), only on a frame whose view holds one of them, and each
 * reads the bed's light from the kept frame at its own pixel moved by the
 * ripples, dimmed by the metres of water over it, adds it after the fog and
 * writes its own depth. The see-through draws follow the water, and the
 * chain's passes read its surface where there is water. The wet look leaves
 * what stands under that water to the water. A frame with no water in view
 * is one pass, as on the tier below.
 *
 * **Colour is the tier's own path** (`postFeaturesFor`). With no post chain
 * it is the material path: Lite's display curve (Khronos PBR Neutral,
 * contrast 1.1), under the weather's and the hour's exposure less what the
 * stare takes of it, with the grade laid on there in every material: the
 * vignette, the colour curves that carry the weather's split-tone and the
 * chase's cast, and the dither (`materialGrade.ts`, read from the frame's
 * block by the air's plugin at the material's last point, and by the
 * dome's, the mist banks', the motes' and the rain's own stages). No pass is
 * added for it, and none for a look with no line: a look whose finish draws
 * one has the scene resolved into a target of its own and one triangle after
 * it (`lineOnly.ts`) writing the canvas with the line in. With a chain every material
 * and every stage hands its linear colour on, unexposed, into a half-float
 * target four samples a pixel, and the chain grades the frame
 * (`postChain.ts`): the far softening, the temporal anti-aliasing and its
 * sharpen, the paint, the grade with its palette (`setPalette`), the chase's
 * cast (`setChase`), the stare's shade and the dread on the lens
 * (`setUnsettle`), and the rain on the lens while there is any. The canvas
 * then takes the grade's one sample a pixel, and the sky leaves the frame's
 * depth as nothing drawn, which the chain reads as the far sky. Lite's linear
 * output is the whole page's once it is on: a tier with no chain made in a
 * page that has drawn one lays the display curve on in its own materials
 * (`linearPage`).
 *
 * **The stare's lens is stepped on every tier** (`stare`, `stareLens.ts`):
 * from the local player's own stare and the Hollow nearest their aim, for
 * the grade's shade and for whoever voices the heartbeat.
 *
 * **The scenery a hike places once is the hike's to ask for**
 * (`hikeScenery.ts`, through `scenery`): the fingerposts at the junctions,
 * the trailhead's car and board and the body at the crest, each made when
 * the renderer stands and its models land (`sceneryMeshes.ts`). Every post
 * is an instance of one draw and every plank of another, their lettering
 * one mesh under one picture; a placed model is a mesh a material. Each is
 * drawn while the view holds it within its reach, and shown for the frame
 * that draws the rain's cover map where it stands in the map's square.
 *
 * **A scene plays on the hike's one camera** (`scenePlay.ts`): the summit's
 * five shots and the cap's turn are stepped once a frame on the player's
 * eye, after it is placed, and what comes back is the frame's camera and
 * its lens. Nothing
 * is made, built again or recorded again for a scene. The chain's passes
 * rebuild a pixel's ray from the pose the frame is drawn with, and its
 * anti-aliasing weighs its history by how far that pose has moved since
 * the last frame and clips it to the new frame's neighbourhood, so a cut is
 * a large move like any other, as it is in the game's own chain; the mask,
 * the rain and every part's test against the view read the same pose. The
 * rain's cover map and a lake's panorama have cameras of their own, which
 * no scene moves.
 *
 * **The endings are the same play.** The death takes the camera down to
 * the ground and closes its dark through the stare's shade, a frame late as
 * the game's passes read it: the grade's on a tier with a chain, the veil's
 * and the exposure's on a tier with none; undone, it lifts over the seconds
 * given. The game never softens the picture at an end (`endingPose` asks
 * for no blur), so no pass is added for one. The end scene is its four
 * shots, the local hiker's own body in the run, the other bodies at the
 * car's door hidden, the world built round the runner, the rain's cover
 * following the camera down the road, and the scenery's car stood at its
 * pose each frame (`sceneryMeshes.ts` `LiteCar`), out of the rain's cover
 * once it has left its place, its tail lamps lit at the catch. The local
 * player's one lamp is worn at the eye of their body wherever a scene shows
 * it and is the car's headlamp from the catch: one light all game, so no
 * scene adds a light and nothing is built again for one.
 *
 * **The sun casts no shadow**: no tier of the game has a shadow map
 * (`quality.ts`), so there is no pass for one and no material reads one.
 * The dark under the parked car is a patch of the scenery's own
 * (`carShadow.ts`), the same on every tier.
 *
 * **A Hollow's figure is a shadow from a mask** (`shadeMask.ts`): its body
 * drawn through its smoke into a target of its own, on the frames with a
 * figure in it, from the bodies its eyes are drawn from, and by no other
 * pass: the body stands hidden and the mask's pass shows it by its own word. With a chain the
 * grade reads the mask; with none the veil does (`shadeVeil.ts`): one
 * triangle multiplied into the frame, last of the see-through draws, with
 * the stare's darkness, hidden while there is neither.
 *
 * **The chase's way down is a channel of mist of its own**
 * (`wayLightMeshes.ts`): the way the app hands the renderer (`setWay`) is
 * stood on the ground a stretch at a time by the scheduler, and drawn at
 * the level the app holds (`setWayLevel`), from the summit scene's turn
 * through the chase. By that level the rest of the frame is dimmed
 * (`wayDimAt`): in the exposure every material ends with on a tier with no
 * chain, in the grade's on a tier with one, and the mist's own colour is
 * made so the dim does not reach it. Where the ground cloud is marched its
 * map is built over the way in place of the trail while the mist is up, so
 * the cloud thins over the path; where none is marched the way's mist is
 * carried on past its banks by a mesh round the eye (`wayFieldMesh.ts`).
 * A hand-authored level has none of it.
 *
 * **The chase's crowd is this screen's own** (`crowdField.ts`), told before
 * each `sync` (`setCrowd`): every figure a pair of eyes
 * (`crowdEyeMeshes.ts`) and, within the mist's reach, a card
 * (`crowdCardMeshes.ts`) drawn in the frame as a dark body and in the
 * haunt's mask as a shade, on the ground the way's mist stands on, asked
 * for a few figures a frame. With no figure both are hidden and nothing is
 * sent.
 */
import {
  NeutralToneMapping, addTask, addToScene, createBankedFreeCamera, createTexture2DFromPixels, createDirectionalLight, createEngine, createHemisphericLight, createPbrMaterial, createSpotLight,
  createPluginUniformBlock, createRenderTarget, createRenderTask, createSceneContext, disposeDevice, disposeEngine, disposeScene, enableAsyncPbrPipelines, enableRenderTaskBreak, enableAsyncShaderMaterialPipelines,
  enableMaterialPlugins, enablePbrLinearOutput, enablePbrMaterialPluginVertexData, getGpuDevice, getProjectionMatrix, holdSharedTextures, keepPbrPipelineCache,
  markLightDirty, markMaterialUboDirty, onEngineDeviceLost, onEngineGpuError, registerScene, renderFrame, setPipelineAsksPerFrame, setSurfaceSize, vec3, waitForGpuIdle,
  whenPbrPipelinesIdle, writePluginUniformBlock,
  type BankedFreeCamera, type DeviceContext, type DirectionalLight, type EngineContext, type HemisphericLight, type MaterialPlugin, type Mesh, type PbrMaterialProps,
  type PluginUniformBlock, type RenderTaskBreak, type SceneContext, type SpotLight,
} from "@babylonjs/lite";
import { gameIdentity } from "../../identity.js";
import { MAX_PLAYERS, PLAYER_EYE_OFFSET, PLAYER_HALF } from "../../sim/constants.js";
import { isFloating } from "../../sim/float.js";
import type { Forest } from "../../sim/forest.js";
import { FOG_DISTANCE } from "../../sim/forestConstants.js";
import type { Level } from "../../sim/level.js";
import { activeTerrainVariant, elevationAt, type LakeSource } from "../../sim/terrain.js";
import type { ListenerPose } from "../listenerPose.js";
import { GRADIENT_MID_STEP, atmosphereUniforms, emptyAtmosphereUniforms, fogGradientAt } from "../atmosphereParams.js";
import { BASE_SPACING_BY_TIER } from "../clipmap.js";
import { clutterReachFor } from "../clutterField.js";
import {
  CLOUD_GROUND_SIZE, CLOUD_GROUND_SPAN, cloudDensityNow, cloudFor, cloudGroundMap, cloudGroundPlanStep, cloudMarchSteps, cloudOn,
  cloudStepsFor, cloudUniforms, emptyCloudUniforms, newCloudGroundPlan, noCloud,
} from "../cloudParams.js";
import type { EngineHandle } from "../engineHandle.js";
import { createDeviceHeld, textureBytes, type HeldDevice, type TextureShape } from "../deviceHeld.js";
import { KEPT_DEVICE, engineOnKept, keepDeviceRefusal, keptMapsBudget } from "../keptDevice.js";
import { KEPT_FOR_NEXT } from "../keptForNext.js";
import { createDeviceMakes, type Makes, type MakesDevice } from "../deviceMakes.js";
import { createDrawnFrames, whenDrawnSettled, whenListedDrawn } from "../drawnSettle.js";
import { readyMarksNow, settleWaitOf } from "../readyMarks.js";
import { createEngineWatch } from "../engineWatch.js";
import { blendedEye, type EyePose } from "../eyeBlend.js";
import { FACE_PATCH_Z_OFFSET, FACE_PATCH_Z_UNITS } from "../facePatches.js";
import { featureTableFor } from "../featureTable.js";
import { FOLIAGE_PLAYERS, FOLIAGE_PLAYER_PARKED, FOLIAGE_PUSHERS, setFoliageWind } from "../foliageUniforms.js";
import { createFrameFit } from "../frameSize.js";
import { nearRadiusFor } from "../forestField.js";
import { GAME_FOV, lensProjection } from "../gameLens.js";
import { hearErrorScopes, readPictureSmall, type FaultListener, type FaultSource } from "../gpuFaults.js";
import { PAINT_PALETTES, gradeRecordUnder, sightUnder, type PaintPaletteName } from "../gradeParams.js";
import { brushBoxes } from "../propBoxes.js";
import { emptyMaterialGradeUniforms, emptyMaterialPaletteUniforms, lookPaletteNow, materialGradeUniforms, materialPaletteUniforms } from "../materialGrade.js";
import { LAMP_ANGLE, LAMP_COLOUR, LAMP_EXPONENT, LAMP_RANGE, lampPlace, lampUnder, type LampState } from "../lampParams.js";
import { AIR_LIGHT_FLOATS, AIR_LIGHTS_MOST, airLightCap, airLightScratch, keepAirLights, type AirLight } from "../airLights.js";
import { ENGINE_LOOK, lookChecked, lookGradeAt, lookLightsAir, lookRain } from "../gameLook.js";
import { createCalmFade } from "../lakeCalmFrame.js";
import { createLakeChoice } from "../lakeChoice.js";
import { createLensCanopy } from "../lensCanopy.js";
import { lensSmooth, lensStrengthUnder } from "../lensParams.js";
import { lightningLights } from "../lightning.js";
import type { CullPose } from "../grassCull.js";
import { writeListenerPose } from "../listenerPose.js";
import { sharedSeconds } from "../oceanWindSea.js";
import { createPaletteFade, type PostView } from "../postFrame.js";
import { shadeSmokeSeconds } from "../shadeMaskParams.js";
import { postFeaturesFor } from "../postParams.js";
import { fittingBed, fittingFeatureTable, fittingLake, fittingOcean, fittingRings, fittingScenery, fittingWaterBump, fittingWaterRings } from "../preparedScene.js";
import { QUALITY, detectTier } from "../quality.js";
import { rainLit, rainMilk, type RainLamp } from "../rainField.js";
import { splashCoverMap } from "../rainParams.js";
import { renderScaleRuns } from "../renderScale.js";
import type { SceneLights } from "../sceneLights.js";
import type { FreecamView, RendererOptions, WorldRenderer } from "../rendererTypes.js";
import type { RenderCloudPath, RenderGame, RenderLamp, RenderPlayer, RenderState } from "./renderGame.js";
import { whenWorldIn } from "../worldWait.js";
import { emptySeaFrameUniforms } from "../seaUniforms.js";
import { startSkySource, type SkySource } from "../skyWorker.js";
import { createSprayThrow, type SprayLight } from "../sprayField.js";
import { SILENT_SURF_SOUND, createSurfSound, fillSurfSound, type SurfSound } from "../surfSound.js";
import type { SkyState } from "../skyState.js";
import { STARE_LENS_REST, stareShadeUnder, type StareLens } from "../stareLens.js";
import { sunAltitudeDeg, whenSkyHeld } from "../skyWait.js";
import { createSyncJobs, finish, jobClockOf, stepSlices, syncJobsRecord, type SyncJobsLast } from "../syncJobs.js";
import { followRoadCentre, terrainTablesFor, type TerrainTables } from "../terrainTables.js";
import { centreMarks, createGroundMarks, fadeMarks, GROUND_MARKS_FULL, GROUND_MARKS_LOW, marksHandle, type GroundMarks } from "../groundMarks.js";
import { createGroundMarksTexture, type GroundMarksTexture } from "./groundMarksTexture.js";
import { terrainCoverFor, terrainSurfaceUnder, terrainUniforms, type TerrainUniformInputs } from "../terrainUniforms.js";
import { createViewBob } from "../viewBob.js";
import { createFloatView, type FloatView } from "../floatView.js";
import { createRiverSurface } from "../riverSurface.js";
import { wetSurfaceUnder } from "../weather.js";
import { wingTime } from "../wingParams.js";
import { WATER_ROWS, lakeWaterRow } from "../waterShading.js";
import { SILENT_WATER_LIFE, createPlayerSlots, pixelAtOneMetre, skyLumaOf } from "../waterLifeInputs.js";
import type { WaterLifeFrame } from "../waterLifeScene.js";
import { emptyWaterFrameUniforms } from "../waterSurface.js";
import { WET_CAP, emptyWetUniforms, setWetCove, setWetSwash, setWetWeather, wetLineFor, wetUniforms, type WetBody, type WetUniforms } from "../wetSurface.js";
import { windRecordUnder, type WindRecord } from "../windParams.js";
import { atmospherePlugin } from "./atmospherePlugin.js";
import { createBladeMeshes, type BladeMeshes } from "./bladeMeshes.js";
import { createLiteBrushes, type LiteBrushes } from "./brushMeshes.js";
import { cameraAxes, projectToCanvas, restAxes, restPlanes, viewCorners, viewPlanes, type CameraPose } from "./cameraPose.js";
import { createCliffMeshes, type CliffMeshes } from "./cliffMeshes.js";
import { createClutterMeshes, type ClutterMeshes } from "./clutterMeshes.js";
import { createDuffMeshes, type DuffMeshes } from "./duffMeshes.js";
import { createForestMeshes, type ForestMeshes } from "./forestMeshes.js";
import { FADE_ROWS_NAME, FRAME_BLOCK, FRAME_PROJECTION_NAME, frameFields, movedWords, writeFrameBlock, type FrameValues, type StageRecord } from "./frameBlock.js";
import { createFrameUploads, uploadCountsCopy, type FrameUploadCounts } from "./frameUploads.js";
import type { PatchWorkRecord } from "../patchWork.js";
import type { RingWorkRecord } from "../ringWork.js";
import type { SeaRingWorkRecord } from "../seaRingWork.js";
import type { ClutterWorkRecord } from "../clutterWork.js";
import type { WorldWorkRead } from "../worldRoutes.js";
import { createLiteGpuTime } from "./gpuTimeReadout.js";
import { GROUND_IMAGES, cloudMapTexture, loadGroundArrays, tableTexture, type CloudMapTexture, type TableTexture } from "./groundTextures.js";
import { createLiteLakes, type LakeFrame, type LiteLakes } from "./lakeMeshes.js";
import { createLiteRivers, type LiteRivers, type RiverFrame } from "./riverMeshes.js";
import { createLiteLakeMirror, type LiteLakeMirror } from "./lakeMirror.js";
import { createLitePanorama, type LitePanorama, type ReflectionRegistry } from "./lakePanorama.js";
import { createLiteMistMeshes, type LiteMistMeshes, type MistFrame } from "./mistMeshes.js";
import { createLiteMotes, type LiteMotes, type MotesFrame } from "./motes.js";
import { notDrawnMembers } from "./notDrawn.js";
import { createLitePostChain, type LitePostChain } from "./postChain.js";
import { createLiteLineOnly, lineOnTier, type LiteLineOnly } from "./lineOnly.js";
import { createLiteShadeMask, type LiteShadeMask } from "./shadeMask.js";
import { createLiteShadeVeil, type LiteShadeVeil } from "./shadeVeil.js";
import { createPropMeshes, type PropMeshes } from "./propMeshes.js";
import { createLiteRain, type LiteRain, type RainFrame } from "./rain.js";
import { createLiteRainMap, type CoverRegistry, type LiteRainMap } from "./rainMap.js";
import { createLiteRainSplash, type LiteRainSplash, type SplashFrame } from "./rainSplash.js";
import { createLiteSeaFft } from "./seaFft.js";
import { createLiteSea, seaLookFor, type LiteSea, type SeaFrame } from "./seaMeshes.js";
import { createSkinClock, type SkinClock } from "./skinnedModels.js";
import { SKY_CAPTURE_BYTES, createLiteSkyCapture, type LiteSkyCapture } from "./skyCapture.js";
import { createLiteSkyDome, type LiteSkyDome } from "./skyDome.js";
import { createLiteSurfSpray, type LiteSurfSpray } from "./surfSpray.js";
import { createTerrainMeshes, type TerrainMeshes } from "./terrainMeshes.js";
import { createLiteWaterBed, type LiteWaterBed } from "./waterBed.js";
import { createWaterBehind } from "./waterBehind.js";
import { createLiteWaterLife, type LiteWaterLife } from "./waterLifeMeshes.js";
import { createLiteWaterPlants, type LiteWaterPlants } from "./waterPlantMeshes.js";
import { createLiteWildlifeMeshes, type LiteWildlifeMeshes } from "./wildlifeMeshes.js";
import { emptyTerrainMaterialUniforms, terrainPlugin, terrainSplitPlugin, terrainWetPlugin } from "./terrainPlugins.js";
import { createWorldLight } from "./worldLight.js";
import depthAheadSource from "../shaders/renderer/depthAhead.wgsl?raw";
import depthAheadCosSource from "../shaders/renderer/depthAheadCos.wgsl?raw";
import depthAheadProjectionSource from "../shaders/renderer/depthAheadProjection.wgsl?raw";
import depthAheadSlopeSource from "../shaders/renderer/depthAheadSlope.wgsl?raw";
import { fill, wgsl } from "../shaders/shaderText.js";
import { PHONE_FRAME_MS, createFramePace } from "../framePace.js";

/**
 * Whether a renderer of this page has drawn a tier with a post chain. Lite's
 * linear output is the whole page's and stays on, so a tier with no chain
 * made after it lays the display curve on in its own materials
 * (`atmospherePlugin`'s `curve`).
 */
let linearPage = false;

/** The display curve's contrast on the material colour path. */
const DISPLAY_CONTRAST = 1.1;

/** How far ahead of the eye the point the camera looks at is put, metres. */
const LOOK_AHEAD = 10;

/** The samples a pixel of the frame's own pass on a tier with no post chain. */
const FRAME_SAMPLES = 4;


/** GPU errors said in the console before the rest are left out: one broken
 * shader reports again every frame. */
const GPU_ERRORS_SAID = 8;

/**
 * The steepest angle from facing the eye the slope-scaled depth offset is worked out at. Past it the vertex normal
 * overstates the slope of the polygons that are drawn, and a patch comes ahead of the ground it should lie over: 82
 * degrees gave the best picture across a lake's bank, the trailhead and the forest (89 and 75 were tried).
 */
export const DEPTH_AHEAD_MAX_DEGREES = 82;
const DEPTH_AHEAD_MIN_COS = Math.cos((DEPTH_AHEAD_MAX_DEGREES * Math.PI) / 180);

/**
 * A depth offset toward the eye, for a surface drawn over another it lies
 * on: the steep ground's patches over the rings. Lite's PBR material has no
 * depth bias, so the vertex stage moves the clip-space depth itself, as
 * Babylon's two halves do. The constant half is `units` of a 24-bit depth
 * buffer's steps (`zOffsetUnits`). The slope-scaled half (`zOffset`) is
 * `slope` times the depth a pixel's step crosses on the surface, which the
 * rasteriser takes from each polygon and a vertex stage has to work out:
 * on a surface turned from the eye by an angle the view's depth changes by
 * its tangent times the depth times a pixel's angle, and the depth buffer's
 * value by that over the depth squared times the projection's constant
 * term. The angle is the vertex normal's, so it is a smooth surface's
 * slope and not each polygon's own, and it is held under
 * `DEPTH_AHEAD_MAX_DEGREES`. Without the slope's half a patch seen at a low
 * angle from near by stands only millimetres ahead of the ground under it,
 * whose coarser triangles show through in whole polygons. Lite's depth
 * runs from 1 at the near plane to 0 far away, so toward the eye is up.
 */
export function depthAheadPlugin(units: number, slope = 0): MaterialPlugin {
  const ahead = units / 2 ** 24;
  const constant = fill(wgsl(depthAheadSource), { ahead: ahead.toExponential(6) });
  const sloped = fill(wgsl(depthAheadCosSource), { depthAheadMinCos: DEPTH_AHEAD_MIN_COS.toExponential(6) })
    + fill(wgsl(depthAheadProjectionSource), { frameBlock: FRAME_BLOCK, frameProjectionName: FRAME_PROJECTION_NAME })
    + fill(wgsl(depthAheadSlopeSource), { slope: slope.toExponential(6), frameBlock: FRAME_BLOCK, fadeRowsName: FADE_ROWS_NAME });
  return {
    name: "DepthAhead",
    priority: 950,
    defines: slope === 0 ? { units } : { units, slope },
    getCustomCode: (stage) => (stage === "vertex" ? { CUSTOM_VERTEX_MAIN_END: slope === 0 ? constant : constant + sloped } : null),
  };
}

/** What stands once the renderer is made: Lite's engine and scene, and what is drawn in it. */
type Standing = {
  engine: EngineContext;
  scene: SceneContext;
  camera: BankedFreeCamera;
  sun: DirectionalLight;
  fill: HemisphericLight;
  /** The local player's headlamp, on the lens (`lampParams.ts`). */
  lamp: SpotLight;
  /** The sky's dome, drawn behind everything (`skyDome.ts`). */
  dome: LiteSkyDome;
  /** The dome's capture, the scene's image-based light (`skyCapture.ts`). */
  capture: LiteSkyCapture;
  /** The frame's block: what every material reads alike, written once a frame (`frameBlock.ts`). */
  shared: PluginUniformBlock;
  /** The post chain, on the tiers with one (`postChain.ts`). */
  chain: LitePostChain | null;
  /** The finish's line on a tier with no chain, whose look asks for one (`lineOnly.ts`). */
  line: LiteLineOnly | null;
  /** The mask the haunt's figures are drawn into (`shadeMask.ts`), which the chain's grade reads. */
  mask: LiteShadeMask | null;
  /** The veil that lays the mask and the stare's shade over the frame on a tier with no chain (`shadeVeil.ts`). */
  veil: LiteShadeVeil | null;
  materials: PbrMaterialProps[];
  terrain: TerrainMeshes | null;
  road: TableTexture | null;
  /** The ground cloud's map, which the ground round the eye is laid into (`groundTextures.ts`). */
  cloudGround: CloudMapTexture | null;
  forest: ForestMeshes | null;
  blades: BladeMeshes | null;
  clutter: ClutterMeshes | null;
  duff: DuffMeshes | null;
  cliffs: CliffMeshes | null;
  props: PropMeshes | null;
  /** A hand-authored level's brushes (`brushMeshes.ts`); null in a forest's world, which draws terrain in their place. */
  brushes: LiteBrushes | null;
  /** The valley mist banks (`mistMeshes.ts`). */
  mist: LiteMistMeshes | null;
  /** The motes, on the tiers that draw them (`motes.ts`). */
  motes: LiteMotes | null;
  /** The way down's mist (`wayLightMeshes.ts`), and the mist beyond its banks on a tier that marches no ground cloud (`wayFieldMesh.ts`); null in a world with no forest. */
  /** The crowd's cards and eyes (`crowdCardMeshes.ts`, `crowdEyeMeshes.ts`); null where there is no mask for the cards. */
  /** The rain's streaks and drips (`rain.ts`). */
  rain: LiteRain;
  /** The rain's cover map and the splashes that land on it, on the tiers that draw them (`rainMap.ts`, `rainSplash.ts`). */
  rainMap: LiteRainMap | null;
  /** The shore panorama a lake's glass reflects, on the tier that draws one (`lakePanorama.ts`); null with no lake. */
  panorama: LitePanorama | null;
  /** The mirror a lake's glass reflects its shore in, on the tier that draws one (`lakeMirror.ts`); null with no lake. */
  mirror: LiteLakeMirror | null;
  splash: LiteRainSplash | null;
  /** The clock every skinned model's clips are read by (`skinnedModels.ts`). */
  skinClock: SkinClock;
  /** The hikers' bodies and the Hollows' eyes (`entityMeshes.ts`), and the lamps the other hikers wear (`wornLamps.ts`). */
  /** The missing hiker's cap, beside the trail (`capMesh.ts`). */
  /** The animals (`wildlifeMeshes.ts`). */
  wildlife: LiteWildlifeMeshes | null;
  /** The scenery a hike places once: the fingerposts, the trailhead's car and board, the body at the crest (`sceneryMeshes.ts`). */
  /** The bed's square every body of water reads its depth from (`waterBed.ts`), and the sea (`seaMeshes.ts`); null in a world with no sea level. */
  bed: LiteWaterBed | null;
  sea: LiteSea | null;
  /** The surf's spray, on the tier that draws it (`surfSpray.ts`), and the rule that throws a burst at a plunge; null elsewhere. */
  spray: { drawn: LiteSurfSpray; thrown: ReturnType<typeof createSprayThrow> } | null;
  /** The lakes' water (`lakeMeshes.ts`); null in a world with no lake. */
  lakes: LiteLakes | null;
  /** The valleys' rivers and estuaries, drawn as a streamed ribbon (`riverMeshes.ts`); null in a world whose terrain has no valleys. */
  rivers: LiteRivers | null;
  /** The lakes' reeds and lilies (`waterPlantMeshes.ts`); null in a world with no lake. */
  waterPlants: LiteWaterPlants | null;
  /** Each lake's midges, dragonflies and frogs (`waterLifeMeshes.ts`), by its place in the list; none in a world without them. */
  waterLives: LiteWaterLife[];
};

/**
 * The pipelines a frame asks for off the page's thread at most while a hike
 * loads. Each ask makes its shader modules on the page's thread first, and
 * the browser compiles what one frame asked for together on its GPU thread,
 * which presents the intro's film: unbounded, a frame of a load asked for 25
 * to 29 pipelines and 50 to 58 modules at once (a forest's species landing
 * together). Four spreads such a burst over a few of the film's frames;
 * whether it is the right number is for a timed machine to say.
 */
export const LOAD_PIPELINE_ASKS_PER_FRAME = 4;

/**
 * A hike's renderer on `canvas` for `forest`'s world (null: a hand-authored
 * level, whose brushes are drawn under the same sky, air and light). Of `options` it reads the tier, the
 * clock, the start, the prepared scene's rings and feature table, whether
 * the rings' first build is deferred, the loader of first builds, the
 * measurement mode and the sky's table; the rest belong to parts not drawn
 * yet. It makes its own engine from its canvas: its options have no place
 * for one.
 */
export function createLiteRenderer<S extends RenderState<P>, P extends RenderPlayer, X>(
  canvas: HTMLCanvasElement, level: Level, forest: Forest | null, options: RendererOptions, game: RenderGame<S, P, X>,
): WorldRenderer<S> & X {
  const tier = options.tier ?? detectTier(globalThis.navigator);
  const look = lookChecked(options.look ?? ENGINE_LOOK);
  const hazeMultiple = look.haze ?? 1;
  const clock = options.clock ?? (() => performance.now());
  /** When the renderer was made, on its clock (ms): the shades' smoke rises from then. */
  const madeAt = clock();
  const lens = lensProjection();
  const { members: absent } = notDrawnMembers();

  // The sky's slices: the page's table or, given none, a source of this renderer's own.
  let ownSky: SkySource | null = null;
  if (options.skyTable === undefined) ownSky = startSkySource(sunAltitudeDeg(look.hour));
  const skyTable = options.skyTable ?? (ownSky as SkySource).table;
  const light = createWorldLight(skyTable, FOG_DISTANCE, { weather: look.weather, hour: look.hour });
  // What the look multiplies the weather's exposure by this moment: its grade's by the sun's height where it has any, else its one gain.
  const lookGain = (): number => lookGradeAt(look, light.hour, light.weather.cloudCover)?.exposure ?? look.exposure;

  // What the terrain is drawn with, each one record filled in place a frame.
  const prepared = options.prepared?.tier === tier ? options.prepared : null;
  const featureTable = forest === null ? null : fittingFeatureTable(prepared, forest.seed) ?? featureTableFor(forest.seed);
  const tables: TerrainTables = forest === null ? { road: null, trail: null, features: null } : terrainTablesFor(forest.seed, featureTable);
  const cover = terrainCoverFor(tier);
  const drawnWith: TerrainUniformInputs = {
    eye: null, wetness: 0, rain: 0, seconds: 0,
    // The sward floor is the shaded ground between the blades: it runs on the tiers that draw them.
    sward: tier !== "low",
    swardLook: look.sward,
    relief: true,
    road: tables.road, trail: tables.trail, features: tables.features,
  };
  const terrainValues = emptyTerrainMaterialUniforms();
  // The ground's marks (`groundMarks.ts`), kept only where the game asks (`RenderSide.marksGround`): none of this exists otherwise.
  let marksKept: { field: GroundMarks; texture: GroundMarksTexture; window: { x: number; z: number; half: number; turns: number; texel: number } } | null = null;
  const wetValues = emptyWetUniforms();
  // The wet look on the scenery's materials, a record a porosity cap: the cap is a material's own, and the rest of
  // the look is the frame's (`frameBlock.ts`), written from the terrain's record above.
  const wetByCap = new Map<number, WetUniforms>();
  const wetAt = (cap: number): WetUniforms => {
    let record = wetByCap.get(cap);
    if (record === undefined) {
      record = emptyWetUniforms();
      record.wetCap[0] = cap;
      wetByCap.set(cap, record);
    }
    return record;
  };
  const forestWet = { leaf: wetAt(WET_CAP.leaf), bark: wetAt(WET_CAP.bark), deadwood: wetAt(WET_CAP.deadwood) };
  /** The frame drawn into, in the engine's pixels: the forest's dither is laid on its rows. */
  const frameSize = { height: canvas.height };
  /** The players that bend the foliage, xyz each: a slot with no player is parked far off. */
  const windPlayers = new Float32Array(FOLIAGE_PLAYERS * 3);
  const airValues = emptyAtmosphereUniforms();
  // The ground cloud (`cloudParams.ts`): the night's mist as a volume the air's plugin marches through in each
  // material, on the tiers the game marches it on, resting on a map of the ground round the eye.
  let cloud = noCloud();
  // Who owns colour: a tier with a post chain draws its scene in linear light for the chain to grade; the rest end
  // every material with the display curve. Half-float targets are every WebGPU device's, so the tier alone decides.
  const postFeatures = postFeaturesFor(tier, true, look.glow);
  // The look's rain, null where it says nothing the engine does not: the streaks, their colour and the lens read it.
  const rainLook = lookRain(look.rain);
  // The cover map's size, grown for a look's splashes that reach past the engine's, and how far ahead of the eye it stands then;
  // and the place it follows then.
  const mapSize = splashCoverMap(rainLook === null ? 0 : rainLook.splashes);
  const mapAhead = mapSize.ahead;
  // The splashes' own share to white, where the look gives one, and their colour then (`LookRain.splashLight`).
  const splashLight = rainLook === null ? null : rainLook.splashLight;
  const splashMilk: [number, number, number] = [1, 1, 1];
  const coverAhead = { x: 0, y: 0, z: 0 };
  const chained = postFeatures.pipeline;
  // A look that asks for its palette on the tier with no chain (`GameLook.paletteOnLow`): the frame's block is laid out with it, so
  // every material that grades lays it on (`blockCarriesPalette`), and here it fades (`setPalette`) and follows the look's grades by
  // the hour as the chain's does. Any other look, and every tier with a chain, makes none of it: the materials, the block and the
  // record are the engine's own.
  const materialPalette = !chained && look.paletteOnLow === true;
  const materialFade = materialPalette ? createPaletteFade(clock, look.palette) : null;
  /** The palette as the material path's grade reads it (`materialPaletteUniforms`), filled in place a frame where a look asks. */
  const paletteValues = emptyMaterialPaletteUniforms();
  const cloudSteps = forest !== null ? cloudStepsFor(postFeatures) : 0;
  /** The cloud as the chain marches it (`cloudUniforms`): the materials march none where there is a chain. */
  const chainCloud = emptyCloudUniforms();
  /** The lights the game hangs in the air, as handed over (read each frame, not copied). */
  let airLights: readonly AirLight[] | null = null;
  /** How many the tier keeps where the look has `air`: none otherwise. */
  const airCap = lookLightsAir(look.air) ? airLightCap(tier) : 0;
  /** The kept lights as the chain reads them, packed in place a frame. */
  const airRows = new Float32Array(AIR_LIGHTS_MOST * AIR_LIGHT_FLOATS);
  const airScratch = airLightScratch();
  /** The camera as the chain's passes rebuild a pixel's ray from it, filled in place a frame. */
  const postView: PostView = { eye: { x: 0, y: 0, z: 0 }, forward: { x: 0, y: 0, z: 1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, fov: lens.fov, aspect: 1 };
  /** The rain on the lens, smoothed (`lensParams.ts`). */
  let lensStrength = 0;
  /** The dark that closes on the frame as the game's side last stepped it, and as the frame shows it. */
  let shownStare: StareLens = STARE_LENS_REST;
  /**
   * The frame's exposure as shown: the weather's and the hour's, less what the closing dark takes of it (`sightUnder`)
   * and what the game dims it by (`RenderLook.dim`) where no chain's grade does.
   */
  const shownExposure = (): number => (chained ? light.exposure : light.exposure * sightUnder(shownStare.level) * side.look.dim);
  /** The material path's grade for the frame (`materialGrade.ts`), filled in place. */
  const gradeValues = emptyMaterialGradeUniforms();
  /** The painted palette asked for before the chain stood: worn at once when it does. */
  let palette: { name: PaintPaletteName; fadeSeconds?: number } | null = null;
  /** Where the ground's map is centred by the 16 m rule, and which map is built (`cloudGroundPlanStep`), with the path and the trail's distance as they stood on the frame that chose the centre. */
  const cloudGroundPlan = newCloudGroundPlan<RenderCloudPath, NonNullable<ReturnType<typeof activeTerrainVariant>["trailDistance"]>>();
  const trailDistanceNow = (): ReturnType<typeof activeTerrainVariant>["trailDistance"] => activeTerrainVariant().trailDistance;
  /** The density the console holds the cloud at, and the density last drawn. */
  let cloudHold: number | null = null;
  let cloudDensity = 0;
  /** What the frame's block is written from: the records above, the eye and the frame's height. */
  const pushers = new Float32Array(FOLIAGE_PUSHERS * 4);
  const frameValues: FrameValues = {
    air: airValues, wet: wetValues, terrain: terrainValues, eye: { x: 0, y: 0, z: 0 }, rows: canvas.height, wingTime: 0, water: emptyWaterFrameUniforms(),
    exposure: light.exposure, contrast: DISPLAY_CONTRAST, clocks: [],
    sea: emptySeaFrameUniforms(), pushers,
  };
  /** The ground's colour and roughness the terrain's materials were last written with. */
  const groundWritten = { r: Number.NaN, g: Number.NaN, b: Number.NaN, roughness: Number.NaN };

  // A forest world has water exactly when its variant declares a sea level: the sea, and the lakes the variant lists.
  const waterLevel = forest === null ? undefined : activeTerrainVariant().waterLevel;
  const lakes: readonly LakeSource[] =
    forest !== null && waterLevel !== undefined
      ? (activeTerrainVariant().waterBodies?.(forest.seed).filter((body): body is LakeSource => body.kind === "lake") ?? [])
      : [];
  // The wet line follows the nearest body, sea or lake, whichever is drawn.
  const wetBodies: WetBody[] = [];
  if (waterLevel !== undefined) {
    wetBodies.push({ ...WATER_ROWS.sea, level: waterLevel, x: 0, z: 0, radius: Number.POSITIVE_INFINITY, bound: Number.POSITIVE_INFINITY });
  }
  for (const lake of lakes) {
    wetBodies.push({ ...lakeWaterRow(lake.murk), level: lake.level, x: lake.x, z: lake.z, radius: lake.shape.shoreMax, bound: lake.bound });
  }
  /** The weather's preset as the lakes' calm follows it (`lakeCalmFrame.ts`): `setWeatherName`. */
  const calmFade = createCalmFade(look.weatherName);
  /** The sun and the fill as the spray takes its colour from them, refilled each frame it is aged. */
  const sprayLights: SprayLight[] = [];
  /** What a frame hands the sea (`SeaFrame`), filled in place. */
  const seaFrame: SeaFrame = { centreX: 0, centreZ: 0, planes: [], corners: new Float32Array(24), seconds: 0, dt: 0, wind: windRecordUnder(light.weather, 0), hour: light.hour, cover: null };
  /** The surf as heard, one record refilled each frame (`surfSound.ts`), and whether this frame's `sync` stepped it: the sound of a frame that did not is silence. */
  const surf: SurfSound = createSurfSound();
  let surfStepped = false;
  /** What a frame hands the lakes (`LakeFrame`), filled in place. */
  const lakeFrame: LakeFrame = {
    eye: { x: 0, y: 0, z: 0 }, forward: { fx: 0, fy: 0, fz: 1 }, planes: [], seconds: 0, dt: 0, weather: light.weather,
    wind: windRecordUnder(light.weather, 0), hour: light.hour, sky: null, environmentIntensity: 0, frameHeight: canvas.height, fov: lens.fov, cover: null,
  };
  /** What a frame hands the valleys' rivers (`RiverFrame`), filled in place. */
  const riverFrame: RiverFrame = {
    eye: { x: 0, y: 0, z: 0 }, planes: [], seconds: 0, dt: 0, weather: light.weather, wind: windRecordUnder(light.weather, 0), sky: null, environmentIntensity: 0,
  };
  /** The square the cover map is drawn over, where a frame draws it. */
  const coverSquare = { x: 0, z: 0, half: mapSize.extent / 2 };
  /** Whether this frame draws the rain's cover map. */
  let coverDrawn = false;
  /**
   * The near forest's coarsest buckets owed to the lake's mirror, and whether the forest's billboards have joined the
   * scene (their bakes settled), with the frames drawn since. The buckets are handed to the mirror's pass only then: a
   * bucket handed over as it is made, while the bakes are in flight, is built by Lite with bindings the device
   * refuses on every frame after; the billboards join when the bakes have settled, Lite builds the scene's draws
   * again for them, and what joins a pass from the frame after that is built whole.
   */
  const mirrorOwed: Mesh[] = [];
  let forestSettled = false;
  let framesSettled = 0;
  /** Whether the water is read through its surface: the tier that keeps the frame behind it. The wet look then leaves what stands under water to the water. */
  let waterThrough = false;
  /** The frame's block as its buffer holds it (`movedWords`): the block these are of, its data as words, and the words sent. */
  let blockOf: PluginUniformBlock | null = null;
  let blockBits: Uint32Array = new Uint32Array(0);
  let blockSent: Uint32Array = new Uint32Array(0);
  const blockRange = { from: 0, to: 0 };

  // The view: where the camera stands and how it is turned, as `sync` last left it.
  const pose: CameraPose = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0 };
  const axes = restAxes();
  let fov = lens.fov;
  /** The camera's pose as the grass is cut to it (`grassCull.ts`): filled in place a frame. */
  const cullPose: CullPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: lens.fov, aspect: 1 };
  let freecam: FreecamView | null = null;
  const bob = createViewBob();
  // A walker afloat rides the sea as it is drawn (`floatView.ts`), made once the sea stands and only where the game floats its walkers.
  let floatView: FloatView | null = null;
  const eyeScratch: EyePose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const listenerPose: ListenerPose = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0 };
  let wind: WindRecord = windRecordUnder(light.weather, 0);
  let windOverride: number | null = null;
  /** When the weather's fade was last stepped, on the renderer's clock (ms). */
  let steppedAt: number | null = null;

  // The rebuilds a crossing starts run as jobs over the frames after it, under the game's per-frame budget
  // (`syncJobs.ts`): `sync` runs this frame's share once every shell has seen the view.
  const jobs = createSyncJobs(jobClockOf(options));
  // The measurement mode (`?gpuTime`): the jobs' record of the last frame, read out as `window.__syncJobs()`. A copy
  // each time: the record is written in place every frame.
  // `__syncJobsReset()` forgets the longest slices recorded, so a reading's are those since the call.
  // `__patchWork()` beside them: the counts of the rock faces asked of the world's worker (`PatchWork.record`), or
  // null where the session has no client of it. `__ringWork()` likewise for the rings (`RingWork.record`),
  // `__seaWork()` for the sea's rings' moves (`SeaRingWork.record`, the rings' client's `sea`), and
  // `__clutterWork()` for the clutter's cells (`ClutterWork.record` with the clutter's own counts, `clutterRecord`).
  // Before the clutter's meshes stand `__clutterWork()` is the client's record alone.
  // `__worldWork()` reads the session's workers: how many, which kind is on which, and the second's preparation.
  const measured = globalThis as {
    __syncJobs?: () => SyncJobsLast; __syncJobsReset?: () => void; __frameUploads?: () => FrameUploadCounts;
    __patchWork?: () => PatchWorkRecord | null; __ringWork?: () => RingWorkRecord | null; __seaWork?: () => SeaRingWorkRecord | null;
    __clutterWork?: () => (ClutterWorkRecord & Partial<NonNullable<ReturnType<ClutterMeshes["clutterRecord"]>>>) | null;
    __worldWork?: () => WorldWorkRead | null;
  };
  if (options.gpuTime === true) {
    // The read-out of what is built at once and how each crossing was judged is on with it (`SyncJobs.watch`).
    jobs.watch(true);
    measured.__syncJobs = () => syncJobsRecord(jobs.last);
    measured.__syncJobsReset = () => jobs.resetLongest();
    measured.__patchWork = () => options.patchWork?.record() ?? null;
    measured.__ringWork = () => options.ringWork?.record() ?? null;
    measured.__seaWork = () => options.ringWork?.sea.record() ?? null;
    measured.__clutterWork = () => (options.clutterWork == null ? null : { ...options.clutterWork.record(), ...(standing?.clutter?.clutterRecord() ?? {}) });
    measured.__worldWork = () => options.worldRead?.() ?? null;
  }
  // What each frame hands to the GPU, and the budget its streamed part is held to (`frameUploads.ts`); the last
  // frame's record is read out beside the jobs', a copy each time too.
  const uploads = createFrameUploads();
  if (options.gpuTime === true) measured.__frameUploads = () => uploadCountsCopy(uploads.last);

  let disposed = false;
  /** The device has failed (`abandon`): the forest's bakes are ended, and a forest made after bakes none. */
  let abandoned = false;
  let standing: Standing | null = null;
  /** The world is in: from then on every pass makes its pipelines at once, as it draws what joins (`whenReady`). */
  let pipelinesAtOnce = false;
  /** The light's version the lights and the cleared frame were last written for. */
  let litVersion = -1;
  /** The film's sheet lightning now (`setLightning`), 0 none; and the level the lights were last written at. */
  let lightning = 0;
  let litLightning = 0;
  /** The lights a flash writes (`lightningLights`): made at the first flash, filled at each after. */
  let flashLights: SceneLights | undefined;
  /**
   * The local player's one lamp as the frame lights it. On the lens through a hike: on while the player's is, at the
   * weather's state (`lampUnder`). Worn at the eye of the local body wherever a scene shows it, lit for the shot
   * whether the player's was or not; dark in the end scene, whose camera is not the eye; and from the catch the car's
   * headlamp, at its nose, as bright as its two lamps and with no dread in it. One light for all of it, so the lights
   * every material reads are the same all game. `at` is where it stands and how it points, and what the light was
   * last written with is beside it.
   */
  const lensLamp: { on: boolean; state: LampState } = { on: false, state: lampUnder(light.weather, 0) };
  const lampAt = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, angle: LAMP_ANGLE, range: LAMP_RANGE };
  /** The lamp as the game's side is handed it a frame: where it stands and how it is lit, for a scene to move. */
  const lampSay: RenderLamp = { at: lampAt, lit: lensLamp };
  const lampWritten = { intensity: Number.NaN, r: 0, g: 0, b: 0, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, angle: LAMP_ANGLE, range: LAMP_RANGE };
  /** The sky's state the dome was last drawn for: the light makes a new one at each apply. */
  let domeSky: SkyState | null = null;
  /** What a frame draws the mist banks with (`MistFrame`), and the sky's state the haze's colours were last read for. */
  let mistFrame: MistFrame | null = null;
  let airSky: SkyState | null = null;
  /** What a frame draws the motes with beside the game's own arguments. */
  const motesFrame: MotesFrame = { seconds: 0, exposure: 0, contrast: DISPLAY_CONTRAST };
  /** The headlamp as the rain reads it: at the eye, along the view, at the frame's state, its intensity 0 while it is off. */
  const rainLamp: RainLamp = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, intensity: 0, angle: LAMP_ANGLE, r: 1, g: 1, b: 1 };
  /** What a frame draws the rain and its splashes with; none before the sky's first slices, as the mist banks'. */
  let rainFrame: RainFrame | null = null;
  let splashFrame: SplashFrame | null = null;
  /** The canopy's water as the rain last stepped it, and the canopy over the lens (`lensCanopy.ts`). */
  let canopyWater = 0;
  const canopyRead = forest === null ? null : createLensCanopy(forest.seed);
  /** The fog gradient's near end, the motes' colour and the one the cloud's is made from: black until the sky's first slices. */
  let nearColour = { r: 0, g: 0, b: 0 };
  /** The view's six planes for the frame (`cameraPose.ts`): what lies in one place is drawn while they hold it. */
  const planes = restPlanes();
  /** What the wildlife is handed each frame (`side.wildlife.ts`), and whether this world has any. */
  const hasWildlife = forest !== null && options.wildlife !== false;
  /** Whether this world has the lakes' insects and frogs: a forest world with a lake, the animals not turned off. */
  const hasWaterLife = hasWildlife && lakes.length > 0;
  /** The lake whose life is heard, and each lake's life's reach (`lakeChoice.ts`). */
  const lakeChoice = createLakeChoice(lakes);
  /** The players by the slots they keep, which a head swarm and a speed are kept by. */
  const playerSlots = createPlayerSlots(MAX_PLAYERS);
  /** What a frame hands the lakes' life, filled in place. */
  const waterLifeFrame: WaterLifeFrame = {
    camX: 0, camY: 0, camZ: 0, tick: 0, dt: 0, time: 0, players: [], weather: light.weather, hour: light.hour, wind: windRecordUnder(light.weather, 0),
    sky: null, skyLuma: 0, pixelAt1m: 0, hollowDistance: Infinity,
  };
  /** Whether this frame's `sync` stepped the lakes' life: the sound of a frame that did not is silence. */
  let waterLifeStepped = false;
  /** The life heard: the lake nearest the camera's (`lakeChoice.ts`). */
  let heardLife: LiteWaterLife | null = null;
  /**
   * The frame's size (`frameSize.ts`): the canvas's box over the tier's scaling, whatever the display's pixel ratio,
   * and under the render scale where a paint pass hides its steps. The surface
   * is the engine's own, once it stands.
   */
  let surface: EngineContext | null = null;
  const frameFit = createFrameFit(tier, renderScaleRuns(postFeatures.paint, options.gpuTime === true), {
    clientWidth: () => canvas.clientWidth,
    clientHeight: () => canvas.clientHeight,
    ratio: () => globalThis.devicePixelRatio ?? 1,
    set: (width, height) => {
      if (surface !== null) setSurfaceSize(surface, width, height);
    },
  });
  /** Ground images still being fetched or decoded. */
  let loading = forest === null ? 0 : GROUND_IMAGES;
  let gpuErrors = 0;
  /**
   * What the device is asked to make of shaders (`deviceMakes.ts`): a frame that asked for a shader module or a
   * pipeline is told to whoever hears a shader compile (`onShaderCompiled`).
   */
  const makes = createDeviceMakes();
  /** The frames drawn, for the wait for the pipelines to settle as the world comes in (`drawnSettle.ts`). */
  const drawnFrames = createDrawnFrames();
  /** The measurement mode's readout of the GPU's own time (`gpuTimeReadout.ts`); none outside it. */
  const gpuTime = options.gpuTime === true ? createLiteGpuTime(canvas, import.meta.env.VITE_BUILD_SHA || "dev") : null;
  /** The watch on the renderer's own engine (`engineWatch.ts`): the hike is told when the device is lost under it. */
  const engineWatch = createEngineWatch();
  /** Frames drawn, and when the renderer stood, on its clock (ms): what a row about a GPU error or a loss says of it. */
  let drawn = 0;
  let stoodAt: number | null = null;
  /** The device was lost under the renderer; the renderer could not be made. */
  let deviceLost = false;
  let unmade = false;
  /** Who is told of the device's errors and of a loss (`gpuFaults.ts`): the hike's record, once the hike has put it there. */
  let heard: FaultListener | null = null;
  /** What the device holds (`deviceHeld.ts`), counted only where the hike sends it on, and the device's error scopes heard. */
  const held = createDeviceHeld();
  let holds = false;
  let stopScopes: () => void = () => undefined;
  /** Whether the renderer started on the device the session before let go of (`keptDevice.ts`): it destroys it as it lets go, one hand-off only. */
  let handed = false;
  /** What the renderer says of itself when the hike's record makes a row; read then, and kept by no frame. */
  const gpuFaults: FaultSource = {
    tell(listener) {
      heard = disposed ? null : listener;
    },
    facts: () => ({
      tier,
      state: disposed ? "gone" : deviceLost ? "lost" : unmade ? "failed" : standing === null ? "making" : "standing",
      frames: drawn,
      stoodMs: stoodAt === null ? null : clock() - stoodAt,
      ...side.facts(),
      rain: light.weather.rain,
      wet: light.weather.wetness,
      night: light.sky?.night ?? 0,
      hour: light.hour,
      lakes: standing?.lakes?.shown ?? 0,
      sea: standing?.sea?.shown ?? false,
    }),
    held: () => (holds ? { ...held.counts } : null),
    judge(done) {
      // In the task of the next frame drawn, where the canvas still holds that frame in every browser.
      const from = drawn;
      const read = (): void => {
        if (drawn === from) return;
        frameEnds.delete(read);
        done(readPictureSmall(canvas, () => canvas.ownerDocument.createElement("canvas")));
      };
      frameEnds.add(read);
      return () => void frameEnds.delete(read);
    },
  };
  const disposal = new AbortController();

  let markSynced: () => void = () => undefined;
  const firstSynced = new Promise<void>((resolve) => {
    markSynced = resolve;
  });

  /**
   * Lets go of what stands: the meshes, the scene, the engine and its device. Where the game asked to keep for the next
   * session, the device was not lost and was not handed to this renderer, the device is kept for the next session's
   * renderer instead (`keptDevice.ts`): the model maps it shares are held once more first, and the PBR pipeline cache,
   * before the scene that holds it goes, and the engine lets go of everything but the device.
   */
  function release(made: Standing): void {
    const refusal = keepDeviceRefusal({ keeping: KEPT_FOR_NEXT.why(), device: KEPT_FOR_NEXT.deviceAsked(), lost: deviceLost, handed });
    let carry: { maps: number; mapsBytes: number; letGo(): void } | null = null;
    if (refusal === null) {
      const maps = holdSharedTextures(made.engine);
      const bytes = maps.textures.reduce((sum, map) => sum + textureBytes(map.texture as unknown as TextureShape), 0);
      // Over the budget the maps go as they would have, and the device alone is kept.
      const within = bytes <= keptMapsBudget(tier);
      if (!within) maps.release();
      const letCacheGo = keepPbrPipelineCache();
      carry = {
        maps: within ? maps.textures.length : 0,
        mapsBytes: within ? bytes : 0,
        letGo: () => {
          maps.release();
          letCacheGo();
        },
      };
    }
    made.chain?.dispose();
    made.line?.dispose();
    made.panorama?.dispose();
    made.mirror?.dispose();
    for (const life of made.waterLives) life.dispose();
    made.waterPlants?.dispose();
    made.lakes?.dispose();
    made.rivers?.dispose();
    made.sea?.dispose();
    made.spray?.drawn.dispose();
    made.wildlife?.dispose();
    side.releaseBodies();
    made.veil?.dispose();
    made.mask?.dispose();
    side.release();
    made.skinClock.dispose();
    made.splash?.dispose();
    made.rain.dispose();
    made.rainMap?.dispose();
    made.motes?.dispose();
    made.mist?.dispose();
    made.props?.dispose();
    made.brushes?.dispose();
    made.cliffs?.dispose();
    made.duff?.dispose();
    made.clutter?.dispose();
    made.blades?.dispose();
    made.forest?.dispose();
    made.terrain?.dispose();
    disposeScene(made.scene);
    if (carry === null) {
      disposeEngine(made.engine);
      KEPT_DEVICE.notHeld(refusal ?? "none");
      return;
    }
    const device: DeviceContext = made.engine.device;
    const lost = getGpuDevice(made.engine).lost;
    disposeEngine(made.engine, { keepDevice: true });
    KEPT_DEVICE.hold({
      device, tier, lost, destroy: () => disposeDevice(device), letGo: carry.letGo, maps: carry.maps, mapsBytes: carry.mapsBytes,
      // What this renderer made on it and has not let go of goes on being counted: the next session reads it at its ready.
      leftover: held.counted ? held.counts : null,
    });
  }

  async function make(): Promise<void> {
    // The tier's scaling of the canvas's pixels: Lite sizes its surface by the
    // device's pixel ratio, held at the ratio the tier draws at.
    // A chain's scene is multisampled in its own target: the canvas then takes the grade's one sample a pixel.
    // The session's first renderer starts on the device the session before let go of, where it kept one at this tier.
    const kept = options.usesKeptDevice === true ? (KEPT_DEVICE.claim(tier) as DeviceContext | null) : null;
    // One it cannot make its engine on is destroyed, and the engine made on a fresh device in the same make.
    const onDevice = await engineOnKept(
      kept,
      (device) => device === null
        ? createEngine(canvas, { msaaSamples: chained ? 1 : FRAME_SAMPLES, maxDevicePixelRatio: 1 / QUALITY[tier].hardwareScaling })
        : createEngine(canvas, { msaaSamples: chained ? 1 : FRAME_SAMPLES, maxDevicePixelRatio: 1 / QUALITY[tier].hardwareScaling, device }),
      disposeDevice,
    );
    const engine = onDevice.engine;
    handed = onDevice.handed;
    if (disposed) {
      disposeEngine(engine);
      return;
    }
    // The frame at the game's own size before anything is made for it.
    surface = engine;
    frameFit.fit();
    // Counted from the device's first shader, and timed from its first frame where the page measures.
    makes.count(getGpuDevice(engine) as unknown as MakesDevice);
    gpuTime?.attach(engine);
    // What the device is asked to hold is counted from its first buffer, for a hike that sends a loss's row on.
    if (heard?.counting === true) {
      holds = true;
      held.count(getGpuDevice(engine) as unknown as HeldDevice);
    } else if (handed || KEPT_FOR_NEXT.keepsDevice()) {
      // And where the device may outlive the renderer, or did outlive the one before (`keptDevice.ts`): what a renderer
      // that keeps it leaves made on it is read at the next session's ready. No loss's row says it.
      held.count(getGpuDevice(engine) as unknown as HeldDevice);
    }
    onEngineGpuError(engine, (error) => {
      if (gpuErrors++ < GPU_ERRORS_SAID) console.error(`the ${gameIdentity().session}'s renderer: ${error.message}`);
      heard?.error(gpuFaults, error, "uncaptured");
    });
    // An error a scope hands back is its popper's to answer, and the hike's to hear of.
    stopScopes = hearErrorScopes(getGpuDevice(engine), (error) => heard?.error(gpuFaults, error, "scope"));
    onEngineDeviceLost(engine, (info) => {
      // Its own letting go destroys the device too: only a loss it did not ask for is said, and told to the hike,
      // which builds the renderer again on a new engine. Nothing is drawn with a lost device meanwhile.
      if (disposed) return;
      console.error(`the ${gameIdentity().session}'s renderer lost its device (${info.reason === undefined ? "no reason given" : info.reason}): ${info.message}`);
      // Told as the renderer stood when it came, then marked lost.
      heard?.lost(gpuFaults, info);
      deviceLost = true;
      engineWatch.fail("lost");
    });
    // The frame's block, before any material: every material's plugins name it.
    const shared = createPluginUniformBlock(engine, FRAME_BLOCK, [...frameFields(materialPalette)], "vertex-fragment");
    // Under a chain every material hands its linear colour on, unexposed, and the scene has no pass but the chain's.
    if (chained) {
      enablePbrLinearOutput();
      linearPage = true;
    }
    // The scene is made with no pass of Lite's own: a tier with a chain draws it into the chain's first target
    // (`postChain.ts`), and a tier with none draws it as Lite's own pass would, the tier's samples a pixel in the
    // canvas's format resolved into the canvas, into a target that stands while the frame's size does (`keep`). Lite
    // records the frame's passes again as a hike loads and when a hiker's lamp joins the scene's lights, and its own
    // pass's target was destroyed and made at each recording.
    // The hike's own pass makes its pipelines off the page's thread, PBR and shader materials alike, a mesh joining it on the
    // frame after its pipeline is ready; the passes whose pictures are kept draw whole or not at all (`drawWhole`); a frame
    // asks for a few at most.
    enableAsyncPbrPipelines();
    enableAsyncShaderMaterialPipelines();
    setPipelineAsksPerFrame(LOAD_PIPELINE_ASKS_PER_FRAME);
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    // A look that asks for a line draws it on this tier too (`lineOnly.ts`): the scene then resolves into a target of its
    // own and one more task, straight after the pass, writes the canvas with the line in. Without a line, none of that is made.
    let line: LiteLineOnly | null = null;
    // A game whose own materials read the frame the opaque draws left (`RenderSide.keepsFrame`) has the scene's pass broken here too, and the frame kept, as the
    // chain does on the tiers that have one; a game that does not ask gets the pass it always had (no break, nothing kept). The water's read through
    // is the high tier's alone, which has a chain: nothing here makes this tier's water read it.
    let sceneKept: RenderTaskBreak | null = null;
    if (!chained) {
      const samples = createRenderTarget({ lbl: "scene-color", format: engine.format, dFormat: "depth24plus-stencil8", samples: FRAME_SAMPLES, size: engine, keep: true });
      line = lineOnTier(chained, look.finish) ? createLiteLineOnly(engine, scene, { samples, sampleCount: FRAME_SAMPLES, camera: () => camera, finish: look.finish, ...(side.keepsFrame === true ? { kept: () => sceneKept } : {}) }) : null;
      const sceneTask = createRenderTask({ name: "scene", rt: samples, rst: line === null ? engine.scRT : line.resolved, clr: true }, engine, scene);
      if (side.keepsFrame === true) sceneKept = enableRenderTaskBreak(sceneTask, engine, { depth: true, keep: true });
      addTask(scene, sceneTask);
      if (line !== null) addTask(scene, line.task);
    }
    scene.imageProcessing.toneMappingEnabled = !chained;
    scene.imageProcessing.toneMapping = NeutralToneMapping;
    scene.imageProcessing.contrast = DISPLAY_CONTRAST;
    // The look's exposure is the whole frame's, once: here where the materials grade, in the grade's record where the chain does. What is lit by its own exposure (the dome, the rain) is not given it a second time.
    scene.imageProcessing.exposure = chained ? 1 : light.exposure * lookGain();

    // Never given controls: the camera is placed by `sync` alone.
    const camera = createBankedFreeCamera(vec3(pose.x, pose.y, pose.z), vec3(pose.x, pose.y, pose.z + LOOK_AHEAD), vec3(0, 1, 0));
    camera.fov = lens.fov;
    camera.nearPlane = lens.near;
    camera.farPlane = lens.far;
    addToScene(scene, camera);
    scene.camera = camera;

    // The local player's headlamp, made first as the game makes it, and off until a frame lights it.
    const lamp = createSpotLight([pose.x, pose.y, pose.z], [0, 0, 1], LAMP_ANGLE, LAMP_EXPONENT, 0);
    lamp.range = LAMP_RANGE;
    lamp.diffuse = [LAMP_COLOUR[0], LAMP_COLOUR[1], LAMP_COLOUR[2]];
    lamp.specular = [LAMP_COLOUR[0], LAMP_COLOUR[1], LAMP_COLOUR[2]];
    addToScene(scene, lamp);
    // The sun and the fill, set by the first frame's light.
    const sun = createDirectionalLight([0, -1, 0], 1);
    const fill = createHemisphericLight([0, 1, 0], 1);
    addToScene(scene, sun);
    addToScene(scene, fill);
    // The lamps the other hikers wear: a light for each one there already is, before any mesh is built.
    side.lights(scene);
    // The sky's dome, the night sky alone until the first frame's light, and its capture as the scene's
    // environment, made before the scene is registered.
    const dome = createLiteSkyDome(engine, scene, shared, chained);
    const capture = await createLiteSkyCapture(engine, scene, dome.table);
    if (disposed) {
      disposeScene(scene);
      disposeEngine(engine);
      return;
    }

    const materials: PbrMaterialProps[] = [];
    let terrain: TerrainMeshes | null = null;
    let road: TableTexture | null = null;
    let trees: ForestMeshes | null = null;
    let blades: BladeMeshes | null = null;
    let clutter: ClutterMeshes | null = null;
    let duff: DuffMeshes | null = null;
    let cliffs: CliffMeshes | null = null;
    let props: PropMeshes | null = null;
    // The valley mist banks ride the same guard as the forest: a hand-authored level has no valley haze.
    const mist = forest === null ? null : createLiteMistMeshes(engine, scene, forest.seed, tier, shared, uploads, chained);
    // The motes are the air's everywhere, on the tiers with the capacity for them.
    const motes = createLiteMotes(engine, scene, tier, shared, uploads, chained);
    // The way down's mist, a forest's alone, on every tier; and the mist beyond its banks where no ground cloud is
    // marched to stand there: the tiers with no chain.
    side.early({ engine, scene, shared });
    // The rain's cover map, on the tiers that draw one, over the terrain the rings draw: the rings, the patches, the
    // props and the cliffs' near buckets stand in it as they are made. Then the rain, which is the weather's
    // everywhere; the splashes, which land on the map, are made after the sea.
    const rainMap = forest === null ? null : createLiteRainMap(engine, scene, tier, mapSize);
    // The shore panorama a lake's glass reflects under its skyline, on the tier that draws one: a pass of its own, made
    // before the scene is registered, which the ground, the far forest, the cliffs' far ring, the props and the lakes'
    // plants stand in as they are made.
    const firstLake = lakes[0];
    const panorama = forest !== null && firstLake !== undefined && tier === "medium" && chained ? createLitePanorama(engine, scene, firstLake, { shared, uploads }) : null;
    // The mirror a lake's glass reflects its shore in, on the tier that draws one: a pass of its own too, drawn only on
    // a frame whose view holds the served lake's glass, which the same parts stand in and the near forest's coarsest
    // buckets besides.
    const mirror = forest !== null && firstLake !== undefined && tier === "high" && chained ? createLiteLakeMirror(engine, scene, firstLake, { player: camera, shared, uploads }) : null;
    /** What stands in a lake's reflections in its own material: `late` for what lands after the first frames, which the panorama's picture is taken again for. */
    const reflectedAs = (late: boolean): ReflectionRegistry | undefined =>
      mirror !== null
        ? mirror.own
        : panorama === null
        ? undefined
        : {
          add: (mesh) => {
            panorama.own.add(mesh);
            if (late) panorama.landed();
          },
          remove: (mesh) => panorama.own.remove(mesh),
        };
    const rain = createLiteRain(engine, scene, tier, rainMap, shared, uploads, chained, rainLook);
    const coverAs = (kind: "terrain" | "hard" | "water"): CoverRegistry | undefined =>
      rainMap === null ? undefined : { add: (mesh) => rainMap.register(mesh, kind), remove: (mesh) => rainMap.unregister(mesh), show: (mesh, shown) => rainMap.show(mesh, shown) };
    /** One registry for a shell that hands its meshes to two. */
    const both = (a: CoverRegistry | undefined, b: CoverRegistry | undefined): CoverRegistry | undefined =>
      a === undefined ? b : b === undefined ? a : { add: (mesh) => (a.add(mesh), b.add(mesh)), remove: (mesh) => (a.remove(mesh), b.remove(mesh)) };
    // The ground cloud's map: read by the chain's far softening, which marches the cloud once a pixel, or by every
    // material's air where a tier marches it with no chain.
    const cloudGround = forest === null && !chained ? null : cloudMapTexture(engine);
    const cloudMap = cloudGround?.texture ?? null;
    /** The air's plugin, one a material: with the cloud's march only where no chain has it, and with the material path's grade where no chain grades the frame. */
    const air = (keep?: number): MaterialPlugin => atmospherePlugin(airValues, cloudMap as NonNullable<typeof cloudMap>, shared, !chained && cloudSteps > 0, !chained, !chained && linearPage, keep, hazeMultiple);
    // The mask the haunt's figures are drawn into, before the scene is registered: the chain's grade reads it, and
    // where there is no chain the veil does, one triangle multiplied into the frame last of all.
    const mask = forest !== null ? createLiteShadeMask(engine, scene, { shared, linear: chained, near: lens.near, far: lens.far, fov: lens.fov }) : null;
    const veil = mask !== null && !chained ? createLiteShadeVeil(engine, scene, createTexture2DFromPixels(engine, new Uint8Array([0, 0, 0, 255]), 1, 1)) : null;
    // The crowd, for as many as any tier keeps: a card each, in the frame and in the mask, out to where the mist has
    // taken the body, and a pair of eyes each at every distance.
    side.masked({ engine, scene, shared, mask });
    // The chain: the scene's pass into its first target and its own passes after, before the scene is registered.
    // The scene's pass is broken, and the frame kept, on the high tier for its water, and on any tier with a chain for a game whose own
    // materials read it (`RenderSide.keepsFrame`).
    const chain = chained && cloudMap !== null ? createLitePostChain(engine, scene, { features: postFeatures, camera, cloudMap, now: clock, keep: tier === "high" || side.keepsFrame === true, uploads, look }) : null;
    // The frame kept, for whatever reads it: the game's own parts are handed it (`RenderMakeLate.behind`).
    const keptFrame = chain === null ? sceneKept : chain.kept;
    const frameBehind = keptFrame === null ? undefined : createWaterBehind(engine, keptFrame);
    // The frame behind the water, on the tier that reads through its water: the sea's, the lip's and every lake's surface read it. A
    // medium tier that keeps the frame for a game's glass draws its water as it always has.
    const behind = tier === "high" ? frameBehind : undefined;
    waterThrough = behind !== undefined;
    if (forest !== null && cloudMap !== null) {
      const arrays = await loadGroundArrays(engine, disposal.signal, () => {
        loading--;
      });
      if (disposed) {
        disposeScene(scene);
        disposeEngine(engine);
        return;
      }
      road = tableTexture(engine, tables.road);
      // The field and its texture come before the terrain's materials, which read the texture.
      if (side.marksGround === true) {
        const { size, cell } = tier === "low" ? GROUND_MARKS_LOW : GROUND_MARKS_FULL;
        const field = createGroundMarks(size, cell);
        const texture = createGroundMarksTexture(engine, field, uploads);
        const window = { x: 0, z: 0, half: (size * cell) / 2, turns: 1 / (size * cell), texel: 1 / size };
        marksKept = { field, texture, window };
        drawnWith.marks = window;
      }
      const textures = {
        ...arrays,
        roadCenter: road.texture,
        trailTable: tableTexture(engine, tables.trail).texture,
        featureTex: tableTexture(engine, tables.features).texture,
        ...(marksKept === null ? {} : { marks: marksKept.texture.texture }),
      };
      const paints = { road: tables.road !== null, trail: tables.trail !== null, features: tables.features !== null, marks: marksKept !== null };
      const surface = terrainSurfaceUnder(light.weather);
      const material = (extra: MaterialPlugin[]): PbrMaterialProps => {
        const made = createPbrMaterial({
          baseColorFactor: [surface.albedo[0], surface.albedo[1], surface.albedo[2], 1],
          metallicFactor: surface.metallic,
          roughnessFactor: surface.roughness,
          usePhysicalLightFalloff: true,
        });
        made.plugins = [
          terrainPlugin(terrainValues, textures, cover.farLow, paints, shared, look.sand),
          terrainWetPlugin(wetValues, shared, look.sand),
          terrainSplitPlugin(),
          air(),
          ...extra,
        ];
        materials.push(made);
        return made;
      };
      terrain = createTerrainMeshes(
        engine, scene,
        // The patches: the ground's material again, a depth offset ahead of the ground they lie on.
        { ground: material([]), patches: material([depthAheadPlugin(-FACE_PATCH_Z_UNITS, -FACE_PATCH_Z_OFFSET)]) },
        forest.seed, tier,
        {
          start: options.start,
          rings: fittingRings(prepared, forest.seed, options.start ?? { x: 0, z: 0 }, BASE_SPACING_BY_TIER[tier]),
          trail: activeTerrainVariant().trailGraph?.(forest.seed) ?? null,
          jobs,
          firstBuilds: options.firstBuilds,
          uploads,
          patchWork: options.patchWork,
          ringWork: options.ringWork,
          cover: coverAs("terrain"),
          reflections: mirror?.ground ?? panorama?.ground,
        },
      );
      if (options.deferClipmap !== true) finish(terrain.firstBuild());
    }
    // The chain's pipelines, asked for as it was made and compiled while the ground's images loaded: in before the scene is
    // registered, which records the chain's pass.
    if (chain !== null) await chain.ready;
    if (line !== null) await line.ready;
    if (disposed) {
      disposeScene(scene);
      disposeEngine(engine);
      return;
    }
    enablePbrMaterialPluginVertexData();
    enableMaterialPlugins(scene);
    await registerScene(scene);
    if (forest !== null && cloudMap !== null && !disposed) {
      // The trees land as their models do: the frames go on meanwhile.
      trees = createForestMeshes(engine, scene, forest.seed, {
        tier,
        // The cells round the start, made ahead with the world for this address (`preparedScenery.ts`).
        ahead: fittingScenery(prepared, forest.seed)?.then((made) => made?.forest ?? null) ?? null,
        nearRadius: nearRadiusFor(tier),
        eye: pose,
        frame: frameSize,
        wet: forestWet,
        air, shared,
        jobs,
        firstBuilds: options.firstBuilds,
        uploads,
        reflections: reflectedAs(true),
        mirrored: mirror === null
          ? undefined
          : {
            add: (mesh) => void mirrorOwed.push(mesh),
            remove: (mesh) => {
              const owed = mirrorOwed.indexOf(mesh);
              if (owed >= 0) mirrorOwed.splice(owed, 1);
              mirror.own.remove(mesh);
            },
          },
      });
      // Settled either way: what landed is what the panorama can draw.
      if (panorama !== null) void trees.ready.then(panorama.landed, panorama.landed);
      const settled = (): void => {
        forestSettled = true;
      };
      if (mirror !== null) void trees.ready.then(settled, settled);
      if (abandoned) trees.abandon();
      // The near field of blade grass, on the tiers that can afford it.
      if (tier !== "low") {
        blades = createBladeMeshes(engine, scene, forest.seed, {
          quality: tier, eye: pose, frame: frameSize, air, shared, jobs, firstBuilds: options.firstBuilds,
          uploads,
          ...(marksKept === null ? {} : { marks: marksKept.texture.texture }),
        });
      }
      // The ground clutter, which lands as its models do. The tiers that draw the blade field draw it over the
      // meadow's near cards and cut the grass class's cards to the view; low draws the cards alone, whole.
      clutter = createClutterMeshes(engine, scene, forest.seed, {
        tier,
        ahead: fittingScenery(prepared, forest.seed)?.then((made) => made?.clutter ?? null) ?? null,
        radiusScale: clutterReachFor(tier),
        nearBlades: tier !== "low",
        cull: tier !== "low",
        eye: pose,
        frame: frameSize,
        wet: wetAt,
        air, shared,
        jobs,
        firstBuilds: options.firstBuilds,
        uploads,
        ...(marksKept === null ? {} : { marks: marksKept.texture.texture }),
        clutterWork: options.clutterWork,
      });
      // The scenery made ahead is the forest's and the clutter's now, until their first lists: the scene this renderer
      // holds for its life lets go of it.
      if (prepared !== null) delete prepared.sceneryAhead;
      // The near field of dead leaves, twigs and small branches, on the same tiers as the blades beside it.
      if (tier !== "low") {
        duff = createDuffMeshes(engine, scene, forest.seed, {
          quality: tier, eye: pose, frame: frameSize, wet: wetAt(WET_CAP.duff), air, shared,
          jobs, firstBuilds: options.firstBuilds, uploads,
        });
      }
      // Rock-wall modules on the faces too steep to stand on, on every tier. At the shipped density the field
      // lays none and no model is fetched.
      cliffs = createCliffMeshes(engine, scene, forest.seed, {
        quality: tier, eye: pose, frame: frameSize, wet: wetAt(WET_CAP.cliff), air, shared, uploads,
        cover: coverAs("hard"), reflections: reflectedAs(true),
      });
      // Every chunk prop the simulation collides with that no other mesh draws, as its box. A world as the game makes
      // it today has none, and none is made.
      props = createPropMeshes(engine, scene, forest.grid, {
        wet: wetAt(WET_CAP.prop), air, shared, firstBuilds: options.firstBuilds, jobs, uploads,
        // The shore's props stand in a lake's reflections as they are.
        cover: both(coverAs("hard"), reflectedAs(false)),
      });
    }
    // A forest draws terrain instead of brushes: a hand-authored level's are drawn only where there is none.
    const brushes = forest === null && level.brushes.length > 0 && !disposed
      ? createLiteBrushes(engine, scene, brushBoxes(level.brushes), { air, uploads })
      : null;
    // The skinned bodies' clock, which every baked model reads.
    const skinClock = createSkinClock(engine);
    // The game's own that join a registered scene (Day Hike's bodies, its cap and its scenery), under the air as the
    // rest of the world is. What of them keeps the rain off stands in the rain's map as hard cover; a car's turned
    // parts stand there under the plugin that turns them.
    if (!disposed) {
      side.late({
        engine, scene, shared, mask, air, wetAt, ahead: depthAheadPlugin, skinClock, behind: frameBehind,
        marks: marksKept === null ? undefined : marksHandle(marksKept.field, pushers),
        hardCover: rainMap === null ? undefined : { add: (mesh, place) => rainMap.register(mesh, "hard", place), remove: (mesh) => rainMap.unregister(mesh) },
      });
    }
    // The animals, which land as their models do; low scales every species' disc to 60%, as the game does.
    const wildlife = !hasWildlife || forest === null || cloudMap === null || disposed
      ? null
      : createLiteWildlifeMeshes(engine, scene, forest.seed, {
        tier,
        radiusScale: tier === "low" ? 0.6 : undefined, firstBuilds: options.firstBuilds, jobs, air, shared, clock: skinClock,
        planes: () => planes, uploads,
      });
    // The water, in a world with a sea level: the bed's square every body of it reads its depth from, round the
    // hike's start, then the sea, then the lakes, each lake one surface, where the world has any.
    let bed: LiteWaterBed | null = null;
    let sea: LiteSea | null = null;
    let spray: Standing["spray"] = null;
    let lakeMeshes: LiteLakes | null = null;
    let waterPlants: LiteWaterPlants | null = null;
    const waterLives: LiteWaterLife[] = [];
    const start = { x: options.start?.x ?? level.playerSpawns[0]?.x ?? 0, z: options.start?.z ?? level.playerSpawns[0]?.z ?? 0 };
    // The wind sea's cascades, on the tier that computes them: made before the sea, whose material binds their
    // pictures. Where they cannot be made the sea draws the baked loop.
    const seaFft = forest !== null && cloudMap !== null && waterLevel !== undefined && !disposed && seaLookFor(tier).fft === true
      ? await createLiteSeaFft(engine, scene, uploads).catch((error: unknown) => {
        console.warn("Ocean: the wind sea's field could not be made; the sea draws without it.", error);
        return null;
      })
      : null;
    // A renderer let go while they were made keeps nothing of them.
    if (disposed) seaFft?.dispose();
    if (forest !== null && cloudMap !== null && waterLevel !== undefined && !disposed) {
      bed = createLiteWaterBed(engine, tier, forest.seed, lakes, waterLevel, start.x, start.z, fittingBed(prepared, forest.seed, tier, start.x, start.z), uploads);
      sea = createLiteSea(engine, scene, forest.seed, tier, {
        start, waterLevel, bed, air, shared,
        rings: fittingWaterRings(prepared, forest.seed, start.x, start.z), ocean: fittingOcean(prepared, forest.seed, tier),
        bump: fittingWaterBump(prepared, forest.seed), uploads, fft: seaFft, behind, water: look.water, ripples: rainLook?.ripples,
        seaWork: options.ringWork?.sea ?? null,
        cover: rainMap === null ? undefined : { add: (mesh, place) => rainMap.register(mesh, "sea", place), remove: (mesh) => rainMap.unregister(mesh), show: (mesh, shown) => rainMap.show(mesh, shown) },
      });
      // The spray of the plunges, on the tier whose sea is the cascades': thrown along the swell's travel while the
      // curl is the lip drawn, else along the face's normal.
      if (seaLookFor(tier).fft === true) {
        spray = { drawn: createLiteSurfSpray(engine, scene, shared, uploads, chained), thrown: createSprayThrow(sea.edge.tracker, sea.edge.cove, waterLevel) };
      }
    }
    if (forest !== null && cloudMap !== null && bed !== null && lakes.length > 0 && !disposed) {
      /** What the world's worker sampled for each lake, where it is that lake's. */
      const pieces = lakes.map((lake, i) => fittingLake(prepared, forest.seed, lake, i));
      lakeMeshes = createLiteLakes(engine, scene, forest.seed, lakes, tier, {
        bed, calm: calmFade, air, shared,
        made: pieces,
        bump: fittingWaterBump(prepared, forest.seed),
        uploads, cover: coverAs("water"), panorama: panorama?.texture, behind, mirror: mirror ?? undefined,
      });
      // A murky lake's reeds, cattails and lilies: placed by the simulation, drawn once.
      waterPlants = createLiteWaterPlants(engine, scene, forest.seed, lakes, {
        eye: pose, frame: frameSize, air, ahead: depthAheadPlugin, shared,
        placements: pieces.map((piece) => piece?.plants ?? null), uploads,
      });
      // The reeds and the lilies stand in the shore's panorama on their own materials, whatever the frame's view holds.
      for (const mesh of waterPlants.meshes) (mirror ?? panorama)?.own.add(mesh, true);
      // The midges, the dragonflies and the frogs of every lake, each placed once and stepped only while the camera is
      // within its lake's reach.
      if (hasWaterLife) {
        lakes.forEach((lake, i) => {
          waterLives.push(createLiteWaterLife(engine, scene, forest.seed, lake, tier, {
            air, shared, planes: () => planes, made: pieces[i]?.life, uploads, linear: chained,
          }));
        });
      }
    }
    // The valleys' rivers and estuaries: a ribbon streamed by the camera's place, drawn after the lakes, where the world's terrain has valleys.
    let riverMeshes: LiteRivers | null = null;
    const riverHooks = forest === null ? undefined : activeTerrainVariant().river;
    if (forest !== null && riverHooks !== undefined && !disposed) {
      riverMeshes = createLiteRivers(engine, scene, forest.seed, tier, { hooks: riverHooks, air, shared, jobs, uploads, bump: fittingWaterBump(prepared, forest.seed) });
    }
    // The splashes, which land on the map, after the sea, whose waves a ring that lands on it rides. Their clocks ride in the
    // frame's block, with the motes' and the rain's.
    const splash = rainMap === null ? null : createLiteRainSplash(engine, scene, tier, rainMap, shared, uploads, chained, rainLook === null ? 0 : rainLook.splashes, sea?.ride ?? null, rainLook === null ? 1 : rainLook.splashFar, rainLook === null ? 0 : rainLook.splashFade);
    frameValues.clocks = [motes?.clocks, rain.clocks, splash?.clocks].filter((clocks): clocks is StageRecord => clocks !== undefined);
    const made: Standing = {
      engine, scene, camera, sun, fill, lamp, dome, capture, shared, chain, line, materials, terrain, road, cloudGround, forest: trees, blades, clutter, duff, cliffs, props, brushes, mist, motes,
      rain, rainMap, panorama, mirror, splash, skinClock, mask, veil, wildlife, bed, sea, spray, lakes: lakeMeshes, rivers: riverMeshes, waterPlants, waterLives,
    };
    if (disposed) {
      release(made);
      return;
    }
    // A palette asked for while the renderer was being made is worn from the first frame.
    if (palette !== null) chain?.setPalette(PAINT_PALETTES[palette.name], 0);
    // And lightning set meanwhile is graded from the first frame.
    if (lightning > 0) chain?.setLightning(lightning);
    // And a way handed over meanwhile is stood on the ground from now.
    side.stood();
    standing = made;
    if (pipelinesAtOnce) scene.syncPipelines = true;
    stoodAt = clock();
  }

  /** Resolved once the renderer stands, or cannot: a failure is said and leaves it empty. */
  const made: Promise<void> = make().catch((error: unknown) => {
    loading = 0;
    unmade = true;
    if (!disposed) console.error(`the ${gameIdentity().session}'s renderer could not be made; nothing of the world is drawn`, error);
  });

  /** The game's side of this renderer, and the methods of its own that the renderer wears beside its own (`renderGame.ts`). */
  const { side, api } = game({
    tier, chained, forest, pose, lens, jobs, uploads, clock,
    stands: () => standing !== null,
    disposed: () => disposed,
    whenMade: made,
    nearColour: () => nearColour,
    redrawCover: () => standing?.rainMap?.redraw(),
  });
  /** The rain map's square as the game's side is handed it on a frame that draws the map, filled in place. */
  const sceneryCover = { x: 0, z: 0, half: mapSize.extent / 2 };

  const handle = {
    isDisposed: false,
    dispose(): void {
      if (handle.isDisposed) return;
      handle.isDisposed = true;
      disposed = true;
      engineWatch.close();
      heard = null;
      stopScopes();
      held.stop();
      makes.stop();
      gpuTime?.dispose();
      marksKept?.texture.dispose();
      marksKept = null;
      stopLoop();
      disposal.abort();
      light.dispose();
      ownSky?.dispose();
      markSynced();
      if (standing !== null) release(standing);
      standing = null;
      surface = null;
      if (options.gpuTime === true) {
        if (measured.__syncJobs !== undefined) delete measured.__syncJobs;
        if (measured.__syncJobsReset !== undefined) delete measured.__syncJobsReset;
        if (measured.__patchWork !== undefined) delete measured.__patchWork;
        if (measured.__ringWork !== undefined) delete measured.__ringWork;
        if (measured.__seaWork !== undefined) delete measured.__seaWork;
        if (measured.__clutterWork !== undefined) delete measured.__clutterWork;
        if (measured.__worldWork !== undefined) delete measured.__worldWork;
        if (measured.__frameUploads !== undefined) delete measured.__frameUploads;
      }
    },
  };

  /** The frames the page is shown, each calling every function `runLoop` was given, then every frame's-end listener. */
  const frames = new Set<() => void>();
  const frameEnds = new Set<() => void>();
  let scheduled: number | null = null;
  // A phone draws every second refresh of a display at 120 Hz, so its frames stay 16.7 ms apart (`framePace.ts`).
  const pace = createFramePace(options.paced === true ? PHONE_FRAME_MS : 0);
  function tick(now: number): void {
    scheduled = requestAnimationFrame(tick);
    if (!pace.due(now)) return;
    for (const frame of [...frames]) frame();
    for (const end of [...frameEnds]) end();
  }
  function stopLoop(frame?: () => void): void {
    if (frame === undefined) frames.clear();
    else frames.delete(frame);
    if (frames.size === 0 && scheduled !== null) {
      cancelAnimationFrame(scheduled);
      scheduled = null;
    }
  }

  /**
   * The lights and the cleared frame, written again when the hour's or the weather's light has moved, or the
   * lightning has: under a flash the fill is lifted by it (`lightningLights`), the sun as it is.
   */
  function relight(made: Standing): void {
    const base = light.lights;
    if (base === null || (litVersion === light.version && litLightning === lightning)) return;
    litVersion = light.version;
    litLightning = lightning;
    const lights = lightning > 0 ? (flashLights = lightningLights(base, lightning, flashLights)) : base;
    const { sun, fill, scene } = made;
    sun.direction.x = light.sunTravel.x;
    sun.direction.y = light.sunTravel.y;
    sun.direction.z = light.sunTravel.z;
    sun.intensity = lights.sun.intensity;
    // A highlight takes the light's own colour, as under Babylon's PBR, which reads no other.
    sun.diffuse = [lights.sun.colour.r, lights.sun.colour.g, lights.sun.colour.b];
    sun.specular = [lights.sun.colour.r, lights.sun.colour.g, lights.sun.colour.b];
    markLightDirty(sun);
    fill.intensity = lights.fill.intensity;
    fill.diffuseColor = [lights.fill.colour.r, lights.fill.colour.g, lights.fill.colour.b];
    fill.specularColor = [lights.fill.colour.r, lights.fill.colour.g, lights.fill.colour.b];
    fill.groundColor = [lights.fill.groundColour.r, lights.fill.groundColour.g, lights.fill.groundColour.b];
    markLightDirty(fill);
    // The cleared frame is the air over the horizon, as the fog's far colour is: what shows on any pixel the dome
    // has not drawn.
    scene.clearColor = { r: lights.air.r, g: lights.air.g, b: lights.air.b, a: 1 };
  }

  /**
   * The dome, drawn again for the sky's state of each apply: its uniforms, and its table where the slice has moved;
   * then its capture, the six faces at the scene's share of the image-based light, as the game's lighting draws its
   * probe again at each apply.
   */
  function redrawSky(made: Standing): void {
    const sky = light.sky;
    const lights = light.lights;
    if (sky === null || lights === null || sky === domeSky) return;
    domeSky = sky;
    const table = made.dome.update(sky, shownExposure(), DISPLAY_CONTRAST);
    if (table > 0) uploads.count("textures", table);
    uploads.marked();
    made.capture.capture(sky, lights.environmentIntensity, pose);
    uploads.count("uniforms", SKY_CAPTURE_BYTES);
  }

  /**
   * The headlamp where the frame has it (`lampAt`), at the frame's state, or at an intensity of 0: written only where
   * any of it has moved, so a still frame writes nothing. A lamp that is dark stands overhead (`lampPlace`), not
   * where it last shone, and is put there once: it is the first light of every mesh, and Lite's clear coat takes
   * what it dims a surface's direct light by from the first light's bearing whatever its intensity, so the car's
   * paint would lose light by where the lamp went dark.
   */
  function placeLamp(made: Standing): void {
    const { lamp } = made;
    const intensity = lensLamp.on ? lensLamp.state.intensity : 0;
    const w = lampWritten;
    const at = lampAt;
    const { r, g, b } = lensLamp.state.colour;
    const lit = intensity > 0;
    const stands = lampPlace(lit, at);
    const moved = w.x !== stands.x || w.y !== stands.y || w.z !== stands.z
      || (lit && (w.dx !== at.dx || w.dy !== at.dy || w.dz !== at.dz || w.angle !== at.angle || w.range !== at.range));
    const recoloured = lit && (w.r !== r || w.g !== g || w.b !== b);
    if (intensity === w.intensity && !moved && !recoloured) return;
    w.intensity = intensity;
    lamp.intensity = intensity;
    w.x = lamp.position.x = stands.x;
    w.y = lamp.position.y = stands.y;
    w.z = lamp.position.z = stands.z;
    if (lit) {
      w.dx = lamp.direction.x = at.dx;
      w.dy = lamp.direction.y = at.dy;
      w.dz = lamp.direction.z = at.dz;
      w.angle = lamp.angle = at.angle;
      w.range = lamp.range = at.range;
      // Its highlight takes its own colour, as the game's lamp's does.
      w.r = r;
      w.g = g;
      w.b = b;
      lamp.diffuse = [r, g, b];
      lamp.specular = [r, g, b];
    }
    markLightDirty(lamp);
  }

  /** The frame's numbers into what stands: the camera, the lights, the exposure and the terrain's materials. */
  function draw(made: Standing, wetness: number): void {
    const { camera, scene } = made;
    camera.position.x = pose.x;
    camera.position.y = pose.y;
    camera.position.z = pose.z;
    camera.target.x = pose.x + axes.fx * LOOK_AHEAD;
    camera.target.y = pose.y + axes.fy * LOOK_AHEAD;
    camera.target.z = pose.z + axes.fz * LOOK_AHEAD;
    camera.upVector.x = axes.ux;
    camera.upVector.y = axes.uy;
    camera.upVector.z = axes.uz;
    camera.fov = fov;
    relight(made);
    placeLamp(made);
    redrawSky(made);
    if (!chained) scene.imageProcessing.exposure = shownExposure() * lookGain();
    // The road's table follows the eye before the uniforms are made: they carry where it is centred.
    if (tables.road !== null && made.road !== null && followRoadCentre(tables.road, pose.z, pose.x)) {
      made.road.write();
      uploads.stream("textures", made.road.bytes);
    }
    terrainUniforms(drawnWith, terrainValues);
    const surface = terrainSurfaceUnder(light.weather);
    terrainValues.terrainAlbedo[0] = surface.albedo[0];
    terrainValues.terrainAlbedo[1] = surface.albedo[1];
    terrainValues.terrainAlbedo[2] = surface.albedo[2];
    setWetWeather(wetness);
    // A level's brushes take the weather's wet as a whole: darker and glossier, written when it moves.
    if (made.brushes !== null) {
      const wet = wetSurfaceUnder(light.weather);
      made.brushes.wet(wet.albedoScale, wet.roughnessScale);
    }
    // Everywhere but under water that is read through its surface, the water above darkens what stands in it: read
    // through, the water dims it by its own depth. The terrain's cap is none; every other material's is its own, and
    // the rest of the look is this record's. The swash's band on the cove is the sea's: while the wet line is a
    // lake's the record carries no cove (`wetUniforms`).
    const wetLine = wetLineFor(wetBodies, pose.x, pose.z);
    wetUniforms({ ...wetLine, attenuate: !waterThrough, cap: 0 }, wetValues);
    // The ground cloud is marched in the tier's steps while it has density: by the chain where there is one, and
    // then by no material.
    atmosphereUniforms(light.air, cloud, made.chain === null ? cloudMarchSteps(cloud) : 0, airValues);
    // No chain: the woods over the way's mist stand in a haze of its colour, in the air every material draws.
    // Where no chain grades the frame, the game adds its own to the air (Day Hike's haze over the way down).
    if (made.chain === null) side.haze(airValues);
    // The camera the passes rebuild a pixel's ray from: the chain's and the line's of the tier with no chain.
    postView.eye = pose;
    postView.forward = { x: axes.fx, y: axes.fy, z: axes.fz };
    postView.right = { x: axes.rx, y: axes.ry, z: axes.rz };
    postView.up = { x: axes.ux, y: axes.uy, z: axes.uz };
    postView.fov = fov;
    postView.aspect = canvas.height > 0 ? canvas.width / canvas.height : 1;
    // The line goes only a little way under the wet line's body, where the look asks (`LookFinish.lineWater`): not where the water is read through
    // its surface, which hides the lines under it already, nor where there is no body.
    const lineWaterOn = !waterThrough && wetLine.level > -1e5;
    const lineSeconds = (clock() - madeAt) / 1000;
    made.line?.setLineWater(postView, wetLine.level, lineWaterOn, lineSeconds);
    if (made.chain !== null) {
      // The chain's frame: the sun and the cloud its far softening marches, and the jitter's next step, before the projection is read for the
      // frame's block.
      made.chain.setLineWater(wetLine.level, lineWaterOn, lineSeconds);
      // A null list keeps none, so the chain lets go of the lights it had; with no cap the chain is not asked at all.
      const kept = airCap > 0 && airLights !== null ? keepAirLights(airLights, postView.eye, postView.forward, airCap, airRows, airScratch) : 0;
      if (airCap > 0) made.chain.setAirLights(airRows, kept);
      made.chain.frame(postView, airValues, cloudUniforms(cloud, cloudMarchSteps(cloud), chainCloud));
    }
    // The terrain's two materials carry the ground's colour and roughness under the weather: written again when it moves.
    if (surface.albedo[0] !== groundWritten.r || surface.albedo[1] !== groundWritten.g || surface.albedo[2] !== groundWritten.b || surface.roughness !== groundWritten.roughness) {
      groundWritten.r = surface.albedo[0];
      groundWritten.g = surface.albedo[1];
      groundWritten.b = surface.albedo[2];
      groundWritten.roughness = surface.roughness;
      for (const material of made.materials) {
        const colour = material.baseColorFactor;
        if (colour !== undefined) {
          colour[0] = surface.albedo[0];
          colour[1] = surface.albedo[1];
          colour[2] = surface.albedo[2];
        }
        material.roughnessFactor = surface.roughness;
        markMaterialUboDirty(material);
      }
      uploads.marked(made.materials.length);
    }
    // What every material reads alike, once: the air, the wet line, the wind and the players, the eye, the frame's
    // height and the terrain's record.
    frameSize.height = canvas.height;
    frameValues.eye = pose;
    frameValues.rows = canvas.height;
    frameValues.wingTime = wingTime(clock());
    frameValues.exposure = shownExposure();
    if (made.chain === null) {
      // No chain: the frame is graded in its materials, by the weather's curves, the chase's cast and the vignette; and, for a look
      // that asks, by the palette the chain's grade would wear this frame (`lookPaletteNow`).
      const record = gradeRecordUnder(light.weather, light.hour, light.sky?.night ?? 0, side.look.unsettle, (clock() - madeAt) / 1000, shownStare, side.look.cast, materialFade === null ? undefined : lookPaletteNow(look, light.hour, light.weather.cloudCover, materialFade.now(), lightning), lookGain());
      frameValues.grade = materialGradeUniforms(light.weather, record, canvas.width, canvas.height, gradeValues);
      if (materialFade !== null) frameValues.palette = materialPaletteUniforms(record.paint, paletteValues);
    }
    // The projection as Lite makes it for the hike's own pass, at the canvas's shape.
    frameValues.projection = getProjectionMatrix(camera, canvas.height > 0 ? canvas.width / canvas.height : 1);
    const { data } = made.shared;
    writeFrameBlock(data, made.shared.offsets, frameValues);
    // The block's buffer is sent the run of words that moved, and nothing on a frame none did.
    if (blockOf !== made.shared) {
      blockOf = made.shared;
      blockBits = new Uint32Array(data.buffer, data.byteOffset, data.length);
      // A buffer that has been sent nothing holds zeros.
      blockSent = new Uint32Array(data.length);
    }
    if (movedWords(blockBits, blockSent, blockRange)) {
      writePluginUniformBlock(made.engine, made.shared, blockRange.from * 4, blockRange.to * 4);
      uploads.count("uniforms", (blockRange.to - blockRange.from) * 4);
    }
  }

  let skyWait: Promise<void> | null = null;

  /** The forest's first lists drawn, once the renderer stands; at once where it cannot, or in a world with no forest. */
  const forestReady: Promise<void> = made.then(() => standing?.forest?.ready);
  /** The session's record of its wait for the world (`readyMarks.ts`): each step below marked the first time it comes. */
  const readyMarks = readyMarksNow();
  // The pipelines this renderer makes, for the session's `compiles`, and each one's making time, for its `stall`.
  readyMarks.countCompiles(() => makes.made, () => makes.compile);
  /** `step`, marked as `name` once it has come (a step that fails is not marked). */
  const marked = <T>(step: Promise<T> | T | undefined, name: "forestReady" | "clutterReady" | "cliffsReady" | "sideReady"): Promise<T | undefined> =>
    Promise.resolve(step).then((value) => {
      readyMarks.mark(name);
      return value;
    });
  /** The device's count as the settling last looked: what a frame since then asked for. */
  let settleSeen: Makes = { ...makes.total };
  const settleLooked = (asked: boolean, compiling: number): void => {
    const now = { ...makes.total };
    readyMarks.settleTry(settleWaitOf(settleSeen, now, asked, compiling));
    settleSeen = now;
  };
  /**
   * `listed` (a shell's first lists handed to its meshes, `firstListed`), and then a frame drawn after it, marked as
   * `name`: the lists round the start are on the GPU and in a picture. At once where there is no such shell.
   */
  const firstDrawn = (listed: Promise<void> | undefined, name: "forestDrawn" | "clutterDrawn"): Promise<void> =>
    whenListedDrawn(drawnFrames, listed).then(() => readyMarks.mark(name));
  /**
   * Everything that lands as its models do, drawn: the forest, the ground clutter and the cliffs, and the forest's and
   * the clutter's first lists round the start in a frame drawn (a session shown before them had no trees and no bushes
   * for its first half second); then a frame drawn whole, no pipeline compiling.
   */
  const sceneryReady: Promise<void> = made
    .then(() => Promise.all([
      marked(standing?.forest?.ready, "forestReady"), marked(standing?.clutter?.ready, "clutterReady"), marked(standing?.cliffs?.ready, "cliffsReady"), marked(side.ready(), "sideReady"),
      firstDrawn(standing?.forest?.firstListed, "forestDrawn"), firstDrawn(standing?.clutter?.firstListed, "clutterDrawn"),
    ]))
    .then(() => {
      readyMarks.mark("sceneryReady");
      if (standing === null) return undefined;
      settleSeen = { ...makes.total };
      return whenDrawnSettled(drawnFrames, () => makes.pending, whenPbrPipelinesIdle, settleLooked).then(() => readyMarks.mark("drawnSettled"));
    });

  const renderer: WorldRenderer<S> & { gpuFaults: FaultSource } = {
    ...absent,
    engine: handle as EngineHandle,
    engineName: "webgpu",
    ownWatch: engineWatch.watch,
    gpuFaults,
    gpuTime,
    onShaderCompiled: (fn) => makes.onMade(fn),
    compileMs: () => makes.makingMs,
    forestReady,
    firstSynced,
    whenMade: made.then(() => standing !== null),
    skyReady() {
      // The sky's slices and the renderer itself: no frame is drawn before both.
      skyWait ??= Promise.all([whenSkyHeld(skyTable, () => light.hour, { signal: disposal.signal }), made]).then(() => {
        skyWait = null;
      });
      return skyWait;
    },
    hasWildlife,
    wildlifeEvents() {
      return side.wildlife.drain(standing?.wildlife?.events);
    },
    wildlifeDirectorLog() {
      return standing?.wildlife?.directorLog() ?? [];
    },
    hasSea: waterLevel !== undefined,
    surfSound() {
      return surfStepped ? surf : SILENT_SURF_SOUND;
    },
    hasWaterLife,
    waterLifeSound() {
      return heardLife !== null && waterLifeStepped ? heardLife.sound() : SILENT_WATER_LIFE;
    },
    whenReady(maxMs) {
      return whenWorldIn(sceneryReady, maxMs).then(() => {
        // Once the world is in, what joins it (another hiker, the car, a Hollow, a lamp that builds the scene again) is
        // drawn from the frame it joins, its pipelines made at once: the passes wait for none.
        pipelinesAtOnce = true;
        if (standing !== null) standing.scene.syncPipelines = true;
      });
    },
    waitingItems() {
      return loading + (standing?.forest?.waiting() ?? 0) + (standing?.clutter?.waiting() ?? 0) + (standing?.cliffs?.waiting() ?? 0) + side.waiting();
    },
    partsWaiting() {
      return side.waiting();
    },
    partsTotal() {
      return side.parts?.();
    },
    baking() {
      return (standing?.forest?.baking() ?? 0) + (standing?.sea?.loopPending === true ? 1 : 0);
    },
    streaming() {
      return uploads.last.streamed > 0 || uploads.last.held > 0 || jobs.busy() || standing?.rainMap?.owed === true;
    },
    gpuDone() {
      return standing === null ? Promise.resolve() : waitForGpuIdle(standing.engine);
    },
    restartAntialiasing() {
      standing?.chain?.restartAntialiasing();
    },
    sync(state, localId, alpha, frame = { dt: 0, sprinting: false }) {
      if (disposed) return;
      // Under a cover with no film playing (a card, a black) no one sees a frame the streamed world's hand-overs crowd:
      // this frame's share up to the cover's larger budget, so the first lists do not wait a frame each. Decided here,
      // before any hand-over of the frame, by the cover showing now; `uploads.close()` ends it with the frame, so no
      // frame of a film or of play has it (`frameUploads.ts`).
      uploads.widen(frame.still === true);
      const now = clock();
      const seconds = now / 1000;
      /** The frame's duration on the renderer's clock, seconds. */
      const dt = steppedAt === null ? 0 : Math.max(0, (now - steppedAt) / 1000);
      // The weather's fade, a frame of the renderer's clock at a time.
      light.step(dt);
      steppedAt = now;
      const weather = light.weather;
      /** The seconds the wind and the water move on: the simulation's, so every peer's move alike; a clock handed in is kept. */
      const sharedNow = options.clock !== undefined ? seconds : sharedSeconds(state.tick, alpha);
      wind = windRecordUnder(weather, sharedNow, windOverride ?? undefined);
      // The players bend the foliage they stand in: up to five, the rest of the slots parked far off in XZ.
      windPlayers.fill(0);
      for (let i = 0; i < FOLIAGE_PLAYERS; i++) {
        windPlayers[i * 3] = FOLIAGE_PLAYER_PARKED;
        windPlayers[i * 3 + 2] = FOLIAGE_PLAYER_PARKED;
      }
      let bending = 0;
      for (const player of state.players.values()) {
        if (bending === FOLIAGE_PLAYERS) break;
        windPlayers[bending * 3] = player.pos.x;
        windPlayers[bending * 3 + 1] = player.pos.y;
        windPlayers[bending * 3 + 2] = player.pos.z;
        bending++;
      }
      setFoliageWind(wind, windPlayers);

      // The render scale under the paint is fed the page's frame, as the game feeds it: a step is fitted by the next frame drawn.
      frameFit.frame(frame.dt);
      // The frame opens for the game's side: its bodies are posed before its scene is stepped.
      side.begin(state, localId, alpha, frame.dt);
      // The headlamp's state under the weather; lit below while the local player's is and the camera is the eye.
      const lampState = lampUnder(weather, seconds);
      lensLamp.state = lampState;
      lensLamp.on = false;
      // The world follows the camera in freecam, the player otherwise.
      let centre: { x: number; z: number } | null = null;
      /** Where the rain's cover map follows: the camera in freecam, as the rings do, and the player otherwise. */
      let coverAt: { x: number; y: number; z: number } | null = null;
      if (freecam !== null) {
        centre = freecam;
        coverAt = pose;
        pose.x = freecam.x;
        pose.y = freecam.y;
        pose.z = freecam.z;
        pose.yaw = freecam.yaw;
        pose.pitch = freecam.pitch;
        pose.roll = freecam.roll ?? 0;
        fov = freecam.fov ?? GAME_FOV;
        // Flying is not walking.
        bob.reset();
      } else {
        const local = state.players.get(localId);
        if (local !== undefined) {
          lensLamp.on = side.lampOn(local);
          const offset = bob.update(
            {
              x: local.pos.x,
              z: local.pos.z,
              speed: Math.sqrt(local.vel.x * local.vel.x + local.vel.z * local.vel.z),
              velY: local.vel.y,
              grounded: local.grounded,
              sprinting: frame.sprinting,
            },
            frame.dt,
          );
          // The eye between the frame's last tick and the one before it; the
          // lateral bob rides the camera's right vector, (cos yaw, 0, -sin yaw).
          const eye = blendedEye(frame.before ?? null, local, alpha, eyeScratch);
          pose.x = eye.x + offset.dx * Math.cos(eye.yaw);
          pose.y = eye.y + PLAYER_EYE_OFFSET + offset.dy;
          pose.z = eye.z - offset.dx * Math.sin(eye.yaw);
          pose.yaw = eye.yaw;
          pose.pitch = eye.pitch;
          pose.roll = offset.roll;
          if (options.floatsInWater === true && standing !== null && standing.sea !== null && waterLevel !== undefined) {
            // The camera rides the surface as the sea's vertex stage draws it here and now, and bobs on it.
            const hooks = activeTerrainVariant().river;
            floatView ??= createFloatView(standing.sea.surface, waterLevel, hooks === undefined || forest === null ? null : createRiverSurface(hooks, forest.seed));
            const ride = floatView.step({
              // The water's level where the walker stands: a river's, where one is, else the sea's.
              afloat: isFloating(local.pos, local.grounded, PLAYER_HALF, (forest === null ? null : activeTerrainVariant().riverLevel?.(forest.seed, local.pos.x, local.pos.z)) ?? waterLevel),
              x: eye.x,
              z: eye.z,
              yaw: eye.yaw,
              speed: Math.sqrt(local.vel.x * local.vel.x + local.vel.z * local.vel.z),
              eyeY: pose.y,
              seconds: sharedNow,
              dt: frame.dt,
              wind,
            });
            pose.y += ride.dy;
            pose.pitch += ride.pitch;
            pose.roll += ride.roll;
          }
          // A scene of the game's may take the camera from the eye just placed, with its lens, and says whom the world
          // is built round and whether the rain's cover goes with the camera (Day Hike's scenes and endings).
          const shot = side.shot(seconds, pose, local, state, localId, alpha);
          fov = shot.fov ?? GAME_FOV;
          centre = shot.centre ?? local.pos;
          coverAt = shot.coverAtEye ? pose : local.pos;
        }
      }
      cameraAxes(pose.yaw, pose.pitch, pose.roll, axes);
      // The lamp: on the lens, at the eye and along the view; or where the frame's scene has it.
      lampAt.x = pose.x;
      lampAt.y = pose.y;
      lampAt.z = pose.z;
      lampAt.dx = axes.fx;
      lampAt.dy = axes.fy;
      lampAt.dz = axes.fz;
      lampAt.angle = LAMP_ANGLE;
      lampAt.range = LAMP_RANGE;
      // A scene of the game's may move the lamp and relight it (Day Hike's end scene has it at the car's nose).
      side.lamp(lampSay);
      drawnWith.eye = pose;
      drawnWith.wetness = weather.wetness;
      drawnWith.rain = weather.rain;
      drawnWith.seconds = seconds;
      // The ground's marks follow the eye, fade and go up to the GPU before the terrain's uniforms say where their window stands.
      if (marksKept !== null) {
        const { field, texture, window } = marksKept;
        centreMarks(field, pose.x, pose.z);
        fadeMarks(field, dt);
        texture.upload();
        window.x = (field.col0 + field.size / 2) * field.cell;
        window.z = (field.row0 + field.size / 2) * field.cell;
      }
      // The canopy over the lens, for whoever hears the drips by it: the forest's own, whatever is drawn.
      if (centre !== null) canopyRead?.over(pose.x, pose.z);
      waterLifeStepped = false;
      surfStepped = false;
      if (standing !== null) {
        // The terrain first, then the shells in the order the game's are handed the view: a frame's jobs go oldest
        // first, and those begun in one frame in this order.
        if (centre !== null) {
          standing.terrain?.update(centre.x, centre.z);
          standing.props?.update(centre.x, centre.z);
          standing.forest?.update(centre.x, centre.z);
          standing.cliffs?.update(centre.x, centre.z);
          standing.clutter?.update(centre.x, centre.z);
          standing.blades?.update(centre.x, centre.z);
          standing.duff?.update(centre.x, centre.z);
        }
        // The blades and the grass class's cards are cut to the view once the camera's pose for the frame is final.
        cullPose.x = pose.x;
        cullPose.y = pose.y;
        cullPose.z = pose.z;
        cullPose.yaw = pose.yaw;
        cullPose.pitch = pose.pitch;
        cullPose.roll = pose.roll;
        cullPose.fov = fov;
        cullPose.aspect = canvas.height > 0 ? canvas.width / canvas.height : 1;
        standing.blades?.cull(cullPose);
        standing.clutter?.cull(cullPose);
        // The haze's colours, read again for each new sky state. There are none until the sky's first slices are in,
        // and no mist bank or mote is drawn before.
        const sky = light.sky;
        const air = light.air;
        if (sky !== null && air !== null && sky !== airSky) {
          airSky = sky;
          mistFrame = { eye: pose, yaw: 0, colour: fogGradientAt(sky, GRADIENT_MID_STEP), air, exposure: 0, contrast: DISPLAY_CONTRAST };
          nearColour = fogGradientAt(sky, 0);
          rainFrame = { eye: pose, yaw: 0, dt: 0, lamp: rainLamp, air, exposure: 0, contrast: DISPLAY_CONTRAST };
          splashFrame = {
            eye: pose, seconds: 0, lamp: rainLamp, sunTravel: light.sunTravel, milk: splashLight === null ? standing.rain.milk : splashMilk, air, exposure: 0,
            contrast: DISPLAY_CONTRAST,
          };
        }
        if (centre !== null && mistFrame !== null) {
          // The mist banks, round the camera's place and turned to its yaw.
          mistFrame.yaw = pose.yaw;
          mistFrame.exposure = shownExposure();
          standing.mist?.update(centre.x, centre.z, weather, wind, seconds, mistFrame);
          // The motes, round the camera the frame is drawn from, in the gradient's near colour.
          motesFrame.seconds = seconds;
          motesFrame.exposure = shownExposure();
          standing.motes?.update(weather, light.hour, nearColour, wind, motesFrame);
        }
        // The game's own in the air (Day Hike's way down: its mist's lights and, with no chain, its field).
        side.afterAir(seconds);
        coverDrawn = false;
        if (coverAt !== null && rainFrame !== null && splashFrame !== null) {
          // The headlamp as the rain reads it: the frame's, where it stands and as it points.
          rainLamp.x = lampAt.x;
          rainLamp.y = lampAt.y;
          rainLamp.z = lampAt.z;
          rainLamp.dx = lampAt.dx;
          rainLamp.dy = lampAt.dy;
          rainLamp.dz = lampAt.dz;
          rainLamp.angle = lampAt.angle;
          rainLamp.intensity = lensLamp.on ? lensLamp.state.intensity : 0;
          rainLamp.r = lensLamp.state.colour.r;
          rainLamp.g = lensLamp.state.colour.g;
          rainLamp.b = lensLamp.state.colour.b;
          // The cover map is drawn with this frame only if a drop or a ring reads it; then the rain, and the
          // splashes on the map.
          if (mapAhead > 0) {
            // Along the camera's heading, (sin yaw, 0, cos yaw), as the streaks' box is placed.
            coverAhead.x = coverAt.x + Math.sin(pose.yaw) * mapAhead;
            coverAhead.y = coverAt.y;
            coverAhead.z = coverAt.z + Math.cos(pose.yaw) * mapAhead;
          }
          coverDrawn = standing.rainMap?.update(mapAhead > 0 ? coverAhead : coverAt, standing.rain.reads(weather)) ?? false;
          rainFrame.yaw = pose.yaw;
          rainFrame.dt = dt;
          rainFrame.exposure = shownExposure();
          standing.rain.update(weather, wind, rainFrame);
          canopyWater = standing.rain.canopyWater;
          splashFrame.seconds = seconds;
          splashFrame.exposure = shownExposure();
          // A look's own light for the splashes: the fog's colour lifted as the streaks' is, then taken its own share to white.
          if (splashLight !== null) rainLit(rainMilk(splashFrame.air.farColour, splashMilk), splashLight, splashMilk);
          standing.splash?.update(weather, splashFrame);
        }
        // The skinned bodies' clock, then the game's bodies from the frame's poses (Day Hike's hikers, the Hollows'
        // eyes and the lamps the other hikers wear): the fades and the paces step by the page's frame, the clips by
        // the renderer's clock.
        standing.skinClock.step(dt);
        side.bodies(dt, lampState);
        // The mask the figures were just written into: drawn from the frame's own camera, on the smoke's clock, and
        // read by the grade while a figure is in it.
        if (standing.mask !== null) {
          standing.mask.place(pose, axes, fov);
          frameValues.smokeTime = shadeSmokeSeconds(now - madeAt);
          standing.chain?.setShades(standing.mask.texture, standing.mask.any);
        }
        // The view's planes for the frame.
        viewPlanes(pose, axes, fov, canvas.height > 0 ? canvas.width / canvas.height : 1, lens.near, lens.far, planes);
        // The game's own, while the view holds them; the rain map's square, on a frame that draws it, for what of
        // them is cover (Day Hike's cap and its scenery).
        let covered: typeof sceneryCover | null = null;
        if (coverDrawn && standing.rainMap !== null) {
          sceneryCover.x = standing.rainMap.centre.x;
          sceneryCover.z = standing.rainMap.centre.z;
          covered = sceneryCover;
        }
        side.seen(planes, covered);
        // The bed's square round the world's centre, for the sea and the lakes alike.
        if (centre !== null) standing.bed?.step(centre.x, centre.z);
        // The sea: its rings round the world's centre, its swell and wind sea on the shared seconds, its edge on the
        // cove, and whether the view holds water. What moves it goes to the frame's block below; the wet ground
        // reads the cove and, on a frame that shows the sea, the swash's table, and the surf is heard by the edge.
        if (standing.sea !== null && centre !== null && waterLevel !== undefined) {
          const f = seaFrame;
          f.centreX = centre.x;
          f.centreZ = centre.z;
          f.planes = planes;
          viewCorners(pose, axes, fov, canvas.height > 0 ? canvas.width / canvas.height : 1, lens.near, lens.far, f.corners as Float32Array);
          f.seconds = sharedNow;
          f.dt = dt;
          f.wind = wind;
          f.hour = light.hour;
          f.cover = null;
          if (coverDrawn && standing.rainMap !== null) {
            coverSquare.x = standing.rainMap.centre.x;
            coverSquare.z = standing.rainMap.centre.z;
            f.cover = coverSquare;
          }
          standing.sea.update(f);
          frameValues.sea = standing.sea.frame;
          // The rain rings the sea as it does a lake: the lakes' record carries it where there are any.
          if (standing.lakes === null) frameValues.water.waterRain[0] = weather.rain;
          const { edge } = standing.sea;
          setWetCove(edge.cove.z0, edge.cove.halfWidth, edge.cove.toeD, edge.cove.faceGrade);
          // The swash's table is packed for the wet ground only on a frame whose view holds the sea's water. Under
          // the sea's wet line the band the swash wets lies on the cove's face no higher than the sheet climbs, which
          // every ring counts as its water (`seaWetBounds`, `SWASH_FACE_LIFT_M`), and under a lake's wet line there
          // is no cove (`wetUniforms`): with no ring's water in view no fragment of the frame's own pass reads the
          // table, and the frame's block, whose ages would otherwise move on every frame, is not sent its 4 KB. The
          // sea's own word comes first in the frame, so the first frame that shows the sea carries that frame's table.
          if (standing.sea.shown) setWetSwash(edge.table.data);
          fillSurfSound(surf, pose, edge.tracker, edge.table, edge.cove, waterLevel, standing.sea.hs, canopyRead?.value ?? 0, frame.dt);
          surfStepped = true;
          // The spray: this frame's plunges near the world's centre throw their bursts, then every burst is aged, and
          // the sprites drawn while one is alive, the foam's white under the sun and the fill.
          if (standing.spray !== null) {
            standing.spray.thrown(standing.sea.curl, standing.sea.travel, centre.x, centre.z, sharedNow, standing.spray.drawn.burst);
            // Under a flash the foam takes the flashed fill, as the lit surfaces do (`relight`).
            const base = light.lights;
            const lights = base !== null && lightning > 0 ? (flashLights = lightningLights(base, lightning, flashLights)) : base;
            sprayLights.length = 0;
            if (lights !== null) {
              sprayLights.push({ r: lights.sun.colour.r, g: lights.sun.colour.g, b: lights.sun.colour.b, intensity: lights.sun.intensity });
              sprayLights.push({ r: lights.fill.colour.r, g: lights.fill.colour.g, b: lights.fill.colour.b, intensity: lights.fill.intensity });
            }
            standing.spray.drawn.update(sharedNow, wind, sprayLights);
          }
        }
        // The lakes' water: each lake's calm and numbers, and each shown while the view holds it. What every lake
        // reads alike goes to the frame's block below.
        if (standing.lakes !== null && centre !== null) {
          const f = lakeFrame;
          f.eye = pose;
          f.forward = axes;
          f.planes = planes;
          f.seconds = sharedNow;
          f.dt = dt;
          f.weather = weather;
          f.wind = wind;
          f.hour = light.hour;
          f.sky = sky;
          f.environmentIntensity = light.lights?.environmentIntensity ?? 0;
          f.frameHeight = canvas.height;
          f.frameWidth = canvas.width;
          f.up = axes;
          f.fov = fov;
          f.cover = null;
          if (coverDrawn && standing.rainMap !== null) {
            coverSquare.x = standing.rainMap.centre.x;
            coverSquare.z = standing.rainMap.centre.z;
            f.cover = coverSquare;
          }
          // The lake the shore's panorama is of: the nearest past its bound, held until another is nearer by a lead.
          // The near forest's coarsest buckets are the mirror's to draw from two frames after the billboards joined.
          if (standing.mirror !== null && forestSettled && framesSettled >= 2) {
            while (mirrorOwed.length > 0) standing.mirror.own.add(mirrorOwed.shift() as Mesh);
          }
          const served = standing.panorama === null && standing.mirror === null ? null : lakeChoice.choose(pose.x, pose.z);
          f.served = served?.index ?? -1;
          if (served !== null) {
            standing.panorama?.setLake(lakes[served.index] as LakeSource);
            standing.mirror?.setLake(lakes[served.index] as LakeSource);
          }
          standing.lakes.update(f);
          frameValues.water = standing.lakes.frame;
          // A sector of the panorama with this frame, while a capture is owed and that lake's glass reads the picture.
          if (served !== null) standing.panorama?.update(sky, weather, standing.lakes.readsShore(served.index));
        }
        // The valleys' water: the ribbon's cells by the camera's place, each shown while the view holds it.
        if (standing.rivers !== null) {
          const f = riverFrame;
          f.eye = pose;
          f.planes = planes;
          f.seconds = sharedNow;
          f.dt = dt;
          f.weather = weather;
          f.wind = wind;
          f.sky = sky;
          f.environmentIntensity = light.lights?.environmentIntensity ?? 0;
          standing.rivers.update(f);
        }
        // The lakes' plants, each kind while the view holds it; the shore's panorama, which looks all the way round,
        // draws them all by its own word.
        standing.waterPlants?.seen(planes);
        // The animals, round the camera in freecam and the player otherwise, judged by the view's planes: the
        // director is handed the sim's place and aim, never the camera's own, which the walk's bob has moved.
        if (standing.wildlife !== null && centre !== null) {
          const aspect = canvas.height > 0 ? canvas.width / canvas.height : 1;
          const local = freecam === null ? state.players.get(localId) : undefined;
          if (local !== undefined) side.wildlife.look(state, local.pos.x, local.pos.y + PLAYER_EYE_OFFSET, local.pos.z, local.yaw, local.pitch, fov, aspect, light.hour, weather.mist);
          else side.wildlife.look(state, pose.x, pose.y, pose.z, pose.yaw, pose.pitch, fov, aspect, light.hour, weather.mist);
          standing.wildlife.update(centre.x, centre.z, state.tick, side.wildlife.players(state), weather, light.hour, side.wildlife.director, dt);
        }
        // The lakes' life, round the camera the frame is drawn from: stepped for a lake within reach, rested otherwise;
        // the life heard is the nearest lake's.
        if (standing.waterLives.length > 0 && centre !== null) {
          const f = waterLifeFrame;
          f.camX = pose.x;
          f.camY = pose.y;
          f.camZ = pose.z;
          f.tick = state.tick;
          f.dt = frame.dt;
          f.time = sharedNow;
          f.players = playerSlots.fill(state.players);
          f.weather = weather;
          f.hour = light.hour;
          f.wind = wind;
          f.sky = sky;
          f.skyLuma = skyLumaOf(sky);
          f.pixelAt1m = pixelAtOneMetre(fov, canvas.height);
          f.hollowDistance = side.wildlife.director.match.hollowDistance;
          const served = lakeChoice.choose(f.camX, f.camZ);
          standing.waterLives.forEach((life, i) => {
            if (lakeChoice.live[i] === 1) life.update(f, shownExposure(), DISPLAY_CONTRAST);
            else life.rest();
          });
          heardLife = served === null ? null : (standing.waterLives[served.index] ?? null);
          waterLifeStepped = true;
        }
        // The ground cloud: the ground round the eye, laid in the map for a centre that moves when the eye is more than
        // 16 m from the last one, and built only on a frame that draws mist (the map is read by nothing else); the
        // frame's density is worked out first, from the night, the haunt and the chase's cast by how far the mist has
        // come in, or the level it is held at.
        if (cloudSteps > 0 && forest !== null && standing.cloudGround !== null) {
          // A game may hold the cloud off a path of its own in place of the trail (Day Hike's way down in the chase):
          // that path's own mist stands there in its place, thin on the path and whole in its banks.
          const over = side.cloudPath();
          cloudDensity = cloudDensityNow(cloudHold, sky?.night ?? 0, side.look.haunt, side.look.cast, side.look.mistIn);
          const next = cloudFor(cloud, cloudDensity, cloudSteps, seconds, side.look.haunt, nearColour);
          // The plan keeps the 16 m rule's centre on every frame, with the path and the trail as they stood where it was chosen.
          const build = cloudGroundPlanStep(cloudGroundPlan, pose.x, pose.z, over, trailDistanceNow, cloudMarchSteps(next) > 0);
          cloud = next;
          if (build && cloudGroundPlan.at !== null) {
            const at = cloudGroundPlan.at;
            const path = cloudGroundPlan.over;
            const trailAt = cloudGroundPlan.trailAt;
            const elevation = (x: number, z: number): number => elevationAt(forest.seed, x, z);
            const ground = path !== null
              ? cloudGroundMap(elevation, at.x, at.z, path.distance, CLOUD_GROUND_SIZE, CLOUD_GROUND_SPAN, path.edge, path.fade)
              : cloudGroundMap(elevation, at.x, at.z, trailAt === undefined ? null : (x, z) => trailAt(forest.seed, x, z));
            standing.cloudGround.lay(ground);
            uploads.stream("textures", standing.cloudGround.bytes);
            cloud = cloudOn(cloud, ground);
          }
        }
        // The dark that closes on the frame, which the game's side steps from the local player's state and from what
        // the eye is turned to (Day Hike's stare, with a death's closing dark riding it).
        const stared = side.stare(state, localId, pose, axes, dt);
        // Rain on the lens: strongest looking up, smoothed over a second.
        lensStrength = lensSmooth(lensStrength, lensStrengthUnder(weather.rain, pose.pitch, rainLook === null ? 1 : rainLook.lens, rainLook === null ? 0 : rainLook.lensFloor), dt);
        // The chain's grade for the frame: before the sky's first slices there is no night factor, and the day's 0
        // stands in, for frames no one sees. The dark as the game's side stepped it rides the grade on a tier with a
        // chain, the veil's and the exposure's on a tier with none.
        shownStare = stared;
        // The game's dim: in the grade's exposure where there is a chain.
        standing.chain?.setDim(side.look.dim);
        standing.chain?.update(weather, light.hour, sky?.night ?? 0, side.look.unsettle, shownStare, lensStrength, side.look.cast);
        // With no chain the veil lays the mask and the stare's darkness over the frame, while there is either.
        standing.veil?.update(standing.mask?.texture ?? null, standing.mask?.any ?? false, stareShadeUnder(shownStare, seconds), canvas.width, canvas.height);
        draw(standing, weather.wetness);
      }
      // This frame's share of the rebuilds the updates above began, once every shell has seen the view.
      jobs.run();
      // What the frame hands over is all said: its record is closed, and the next frame's budget is whole.
      uploads.close();
      if (centre !== null) markSynced();
    },
    listener() {
      writeListenerPose(listenerPose, pose.x, pose.y, pose.z, pose.yaw, pose.pitch);
      return listenerPose;
    },
    cameraPosition() {
      return { x: pose.x, y: pose.y, z: pose.z };
    },
    project(pos) {
      return projectToCanvas(pose, axes, fov, lens.near, canvas.clientWidth, canvas.clientHeight, pos.x, pos.y, pos.z);
    },
    resize() {
      // Read again whatever was last seen.
      frameFit.refit();
      if (standing !== null) frameFit.fit();
    },
    drawFrame(asks) {
      if (standing === null || engineWatch.failed("lost")) return;
      // What this frame may ask for while the hike loads: the caller's number under a film it paces by, else the renderer's own.
      setPipelineAsksPerFrame(asks ?? LOAD_PIPELINE_ASKS_PER_FRAME);
      // While the scene is built again for a new hiker's lamp, nothing of it is drawn (`wornLamps.ts`).
      if (side.rebuilding()) return;
      // The frame sized again where the canvas's box, the display's ratio or the render scale has moved.
      frameFit.fit();
      // The hike's own surface alone: a billboard's bake has another, drawn when the bake is (`impostorBake.ts`).
      renderFrame(standing.engine, 1000 / 60, [standing.engine]);
      // The caller's number was this frame's alone: whatever else draws (a bake's own frames) asks by the renderer's.
      if (asks !== undefined) setPipelineAsksPerFrame(LOAD_PIPELINE_ASKS_PER_FRAME);
      if (forestSettled) framesSettled++;
      drawn++;
      // The cover map is drawn with the frame that asked for it, and no other.
      standing.rainMap?.frameDrawn();
      // And a sector of the shore's panorama with the frame that drew it.
      standing.panorama?.frameDrawn();
      // And the lake's mirror with the frame that drew it.
      standing.mirror?.frameDrawn();
      // And the wind sea's cascades with the frame that asked for them.
      standing.sea?.frameDrawn();
      // A frame that asked the device for a shader module or a pipeline is told of, and the measurement mode's line written;
      // and whoever waits for the pipelines to settle hears of the frame.
      drawnFrames.drawn(makes.frameEnd());
      gpuTime?.frameEnd();
    },
    runLoop(frame) {
      if (disposed) return;
      frames.add(frame);
      scheduled ??= requestAnimationFrame(tick);
    },
    stopLoop,
    onFrameEnd(fn) {
      frameEnds.add(fn);
      return () => void frameEnds.delete(fn);
    },
    impostorBakes() {
      return standing?.forest?.impostorBakes() ?? [];
    },
    abandon() {
      abandoned = true;
      standing?.forest?.abandon();
    },
    dispose() {
      // Every shader module and pipeline is the device's, which goes with this renderer: the next hike's makes its own.
      handle.dispose();
    },
    setFreecam(view) {
      freecam = view;
    },
    setHour(hour) {
      light.setHour(hour);
    },
    setWeather(next, fadeSeconds) {
      light.setWeather(next, fadeSeconds);
    },
    setWeatherName(name, fadeSeconds = 3) {
      calmFade.name(name, fadeSeconds, light.hour);
    },
    setView(hour, weather) {
      light.setView(hour, weather);
    },
    followHour(hour) {
      light.followHour(hour);
    },
    setBobScale(scale) {
      bob.setScale(scale);
    },
    setPalette(name, fadeSeconds) {
      // On the material path the palette is worn only by a look that asks for it there (`GameLook.paletteOnLow`).
      palette = { name, fadeSeconds };
      materialFade?.set(PAINT_PALETTES[name], fadeSeconds);
      standing?.chain?.setPalette(PAINT_PALETTES[name], fadeSeconds);
    },
    setDepthOfField() {
      // The game's chain has no depth of field: nothing to draw.
    },
    setMist(density) {
      cloudHold = density === null ? null : Math.max(0, Math.min(1, density));
      return cloudHold ?? cloudDensity;
    },
    setAirLights(lights) {
      airLights = lights;
    },
    wind() {
      return wind;
    },
    canopyWater() {
      return canopyWater;
    },
    canopyOver() {
      return canopyRead?.value ?? 0;
    },
    setLightning(level) {
      lightning = level > 0 ? level : 0;
      // The flare is the grade's: the chain lifts its palette by it (`LitePostChain.setLightning`).
      standing?.chain?.setLightning(lightning);
    },
    setWindOverride(next) {
      const held = next === null ? null : Math.min(1, Math.max(0, next));
      // A wind newly held is a sea that has long followed it: the sea takes its speed at once rather than a minute on.
      if (held !== windOverride) standing?.sea?.settleWind();
      windOverride = held;
    },
    async buildFirstClipmap(sliceMs, onRing) {
      await made;
      const terrain = standing?.terrain ?? null;
      if (terrain !== null) await stepSlices(terrain.firstBuild(onRing), sliceMs, () => disposed);
    },
    buildClipmapNow() {
      const terrain = standing?.terrain ?? null;
      if (terrain !== null) finish(terrain.firstBuild());
    },
  };
  return Object.assign(renderer, api);
}

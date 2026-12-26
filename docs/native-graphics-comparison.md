# How the Windows viewer draws the car

The [fork’s default branch][fork] is an older Pitwall. It has 346 fewer commits and no unique commits relative to [our main][main]. Its [Windows branch][desktop] adds four commits on top of our main. Both have the same `static/` Git tree (`faf320a1`). Deploying that branch to Vercel would give us the same browser graphics. The new renderer lives in a separate C++ and Direct3D 11 application.

## What the pictures establish

In the [launch video][video] around 4–8 seconds, the Windows chase shot has a grey sky, broken reflections and a fine haze behind the tyres. The web shot has a bright blue sky, stronger red light on the road and a much clearer mirror image. The subdued reflections help the Windows car sit in the scene. The framing and lighting differ, so this clip cannot isolate edge quality. The [headline photo][photo] combines 144 renders in photo mode.

I inspected the release files and footage without running the Windows executable. The [author’s test][benchmark] reports 78 fps on Windows and 46 in Chrome on one RX 570. Both presented at 1080p, but Windows shaded 1056 × 594 internally and Chrome shaded 1305 × 734. That gives Windows about 35% fewer pixels per frame.

## Why a car can look sharper with fewer triangles

| Model | Close | Medium | Far |
| --- | ---: | ---: | ---: |
| Browser NOVA | 263,091 | 57,281 | 8,142 |
| [Windows release][release] | 201,020 | 46,230 | 7,716 |

These are asset counts. I summed index counts per detail level and divided by three, using the [NOVA GLBs][assets] and the [part records][parts] in the shipped `car.pwm`. Visibility and extra geometry affect actual draw counts. Two 4096 × 4096 maps give the Windows [car shader][surface] fine changes in reflection direction and shading in recesses.

The [browser preview][motion] tracks the selected chassis accurately but assigns that motion to the wheels too. Its [history buffer][history] shrinks when the scene resolution drops. Windows [tracks moving parts][velocity] separately, follows the hubs at speed and [reconstructs the picture][resolve] using [full display resolution history][buffers]. It also [separates the shadow][shadow] before blurring the road. These are promising ways to keep thin suspension edges stable and the contact shadow under the tyres during a pan.

## Onboard comparison

I checked car 103 on the stopped grid in Chrome at 1280 × 720 with High selected. The fork’s [old onboard][legacy] looks through the roll hoop. Our main shows a steering wheel but crops the mirrors. [PR #151][visor] fits both mirrors at 82°. In one run the preview scaled down to 79% internally. Holding it at full resolution improved the dial edges, but glove shapes and small labels still looked soft.

The [Windows onboard][onboard] sits 1.13 m above the chassis origin at 66°. Its closest web equivalent is the [T-cam][tcam]. The video gives no evidence of a better driver-eye cockpit.

## What to test first

1. Lock a replay, camera, lighting and render budget. Compare wheel and wing edges in motion with full-resolution history and separate part velocities. Check shadow drift during the same pan.
2. Inspect the wheel, gloves and mirror housings at full resolution. Improve their shapes and surface detail before adding triangles across the whole car.
3. In the same wet chase shot, vary road roughness and tail-light reflection strength independently. Record frame time alongside each capture.

[fork]: https://github.com/TurtlesMaster1/pitwall/tree/062fa758385e2fcd13368379027672235c7c78e8
[main]: https://github.com/siddharthahiremath/pitwall/tree/fdcea85abdba6f201d3521c3228110cedfa5edf7
[desktop]: https://github.com/TurtlesMaster1/pitwall/tree/e6af3746b1d7a32e177bc6da43de06fa00a58a48/desktop
[video]: https://github.com/TurtlesMaster1/pitwall/releases/download/desktop-v1.0.0/PITWALL-windows-launch.mp4
[photo]: https://github.com/TurtlesMaster1/pitwall/blob/baa47847db50b4f7073203e669536b452a944b55/desktop/README.md#L24-L28
[benchmark]: https://github.com/TurtlesMaster1/pitwall/blob/e6af3746b1d7a32e177bc6da43de06fa00a58a48/desktop/README.md#L43-L59
[release]: https://github.com/TurtlesMaster1/pitwall/releases/tag/desktop-v1.0.0
[assets]: https://github.com/siddharthahiremath/pitwall/tree/fdcea85abdba6f201d3521c3228110cedfa5edf7/static/assets
[parts]: https://github.com/TurtlesMaster1/pitwall/blob/e6af3746b1d7a32e177bc6da43de06fa00a58a48/desktop/src/main.cpp#L1560-L1586
[surface]: https://github.com/TurtlesMaster1/pitwall/blob/e6af3746b1d7a32e177bc6da43de06fa00a58a48/desktop/shaders/car.hlsli#L443-L463
[motion]: https://github.com/siddharthahiremath/pitwall/blob/d7c42f803cef09548c4d5d4cdbc41c17af4878ea/static/js/three/broadcast.js#L352-L403
[history]: https://github.com/siddharthahiremath/pitwall/blob/d7c42f803cef09548c4d5d4cdbc41c17af4878ea/static/js/three/temporal.js#L137-L160
[velocity]: https://github.com/TurtlesMaster1/pitwall/blob/e6af3746b1d7a32e177bc6da43de06fa00a58a48/desktop/src/main.cpp#L2396-L2405
[resolve]: https://github.com/TurtlesMaster1/pitwall/blob/e6af3746b1d7a32e177bc6da43de06fa00a58a48/desktop/shaders/post.hlsl#L167-L253
[buffers]: https://github.com/TurtlesMaster1/pitwall/blob/e6af3746b1d7a32e177bc6da43de06fa00a58a48/desktop/src/main.cpp#L1898-L1923
[shadow]: https://github.com/TurtlesMaster1/pitwall/blob/e6af3746b1d7a32e177bc6da43de06fa00a58a48/desktop/shaders/post.hlsl#L310-L338
[legacy]: https://github.com/TurtlesMaster1/pitwall/blob/062fa758385e2fcd13368379027672235c7c78e8/static/js/three/view3d.js#L1536-L1539
[visor]: https://github.com/siddharthahiremath/pitwall/blob/d7c42f803cef09548c4d5d4cdbc41c17af4878ea/static/js/three/view3d.js#L2860-L2869
[onboard]: https://github.com/TurtlesMaster1/pitwall/blob/e6af3746b1d7a32e177bc6da43de06fa00a58a48/desktop/src/main.cpp#L1075-L1080
[tcam]: https://github.com/siddharthahiremath/pitwall/blob/d7c42f803cef09548c4d5d4cdbc41c17af4878ea/static/js/three/rollhoop.js#L9-L30

# Pitwall for Windows

The live bot race in 3D as a native Windows program: C++17 and Direct3D 11, no browser and no game engine.

![TV camera at golden hour](docs/golden-hour.jpg)

## Run it

Download `PITWALL-windows-x64.zip` (322 MB) from [this release](https://github.com/TurtlesMaster1/pitwall/releases/tag/desktop-v1.0.0), unpack it and start `PITWALL.exe`. Nothing is installed. The program needs its `data` folder (595 MB of models and pictures), which is why only the program itself is in this repository (`bin/PITWALL.exe`).

It needs 64-bit Windows 10 or 11, a Direct3D 11 graphics card and about 2 GB of free memory. The program is not signed, so Windows may warn on the first start.

It reads the same public feeds as the site. If the race server does not answer, a recorded race start plays and the app keeps trying to go live.

| Key | Does |
|---|---|
| Up, Down or click a name | change car |
| C | next camera: TV, chase, onboard, nose, helicopter |
| D or Space | automatic director |
| T | time of day |
| 1 2 3 4 | F1, F2, F3, Practice |
| Drag, wheel | orbit, zoom |
| H, M, F3 | hide the display, sound, frame rate and pass timings |
| F12 | save a photo-quality picture to Pictures\PITWALL |
| Q | quiet mode |
| Esc, F11 | leave or enter full screen |

F12 pictures average 144 frames over the time a camera shutter is open, so they look better than the moving picture. The screenshot above is one of them.

### Linux

The Windows program also runs through Wine. On Ubuntu or Debian:

```sh
sudo apt install wine wine64 unzip
unzip PITWALL-windows-x64.zip && cd PITWALL
wget https://raw.githubusercontent.com/TurtlesMaster1/pitwall/feat/windows-desktop-app/desktop/linux/pitwall.sh
sh pitwall.sh
```

[`linux/pitwall.sh`](linux/pitwall.sh) keeps the app in its own Wine folder (`~/.local/share/pitwall-wine`) and passes options on to the program. Tested with Wine 10 on Ubuntu, with the live race and the recorded one, on a machine without a graphics card: the picture is right, at about 2 fps. It has not been tried with a real graphics card on Linux. DXVK crashed on that machine, so the script uses Wine's own Direct3D.

## Speed

Measured on one PC (AMD RX 570 4 GB, 12-thread CPU, 100 Hz screen) in a 1920 x 1080 window, with the site's own wet race replay, the same car, and the TV and chase cameras for 30 seconds each. Both sides lower their internal resolution on their own.

| | Website in Chrome, Auto (High) | This app |
|---|---|---|
| Average frame rate | 46 fps | 78 fps |
| 1% low | 22 fps | 41 fps |
| 99th percentile frame time | 40.5 ms | 25.1 ms |
| Start to first race picture | 33 s, empty cache | 2 s |
| Processor use, all cores | 15 % | 2 % |
| Memory | 2.2 GB | 1.2 GB |
| Internal resolution | 1305 x 734 | 1056 x 594 |
| Download | 6 MB | 322 MB |

`PITWALL.exe --log frames.csv` writes the time of every frame. In a window that is not active the app slows down to 50 fps, unless it is logging.

## What it draws

- 22 cars with player liveries from the site, and separate broken parts for front, rear and side damage
- a countryside circuit built from the live track: woods, mown and long grass, gravel, kerbs, fences, pit buildings
- day, golden hour, dusk and night, rain, spray and wet asphalt
- internal resolution that follows the graphics card's speed

## Build

Needs the Visual Studio Build Tools (C++ and Windows SDK) and Python 3. From an **x64 Native Tools Command Prompt**:

```bat
cd desktop
build.bat
```

This writes `bin\PITWALL.exe` and the compiled shaders to `bin\data`. Copy the other files of the release's `data` folder next to them. CI builds the program and shaders on every change to `desktop/` (`.github/workflows/windows-desktop.yml`).

`scripts/` also holds the scripts that made the models and pictures. They need Blender 5.1 and the original downloads listed in the credits, and are here for reference.

## Credits

Car model proportions are adapted from "F1 - 2022" by timo74, CC BY 4.0. All other sources and licences are in [CREDITS.txt](CREDITS.txt), which ships with the program. Brands drawn on the built-in cars and boards are invented; player liveries show what players painted.

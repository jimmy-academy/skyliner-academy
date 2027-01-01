# 青衣車務控制中心：機場快綫＋東涌綫

A full-screen, mobile-first PWA operations game set on Hong Kong's MTR Airport Express and Tung Chung Line.
You run the control centre: drag trains out of Siu Ho Wan Depot, flip signals, clear faulty trains and keep
platforms from overflowing — directly on a night map of the real line.

Vite + React + TypeScript + HTML5 Canvas. No backend; progress is kept in `localStorage`.

## Run

```bash
npm install
npm run dev      # local dev server (also reachable from a phone on the same Wi-Fi)
npm run build    # type-check + production build into dist/
npm run preview  # serve the production build
```

## Put it on an iPhone

A Home Screen install needs the built files on an HTTPS address.

1. Push this repository to GitHub.
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. The included workflow (`.github/workflows/deploy.yml`) builds and publishes on every push to `main`.
4. Open the published address in Safari → **Share → Add to Home Screen**.

It then launches full-screen like a native app, in portrait (map turned so the airport is at the top) or
landscape (north up), and works offline after the first load.

## How to play

| Action | How |
| --- | --- |
| Dispatch a train | Drag the teal (AEL) or orange (TCL) depot chip onto `往香港` / `往機場` / `往東涌` |
| Straight to a station (直達 / 救場) | Drag a depot chip onto a station of its line — each station has one target per direction, so you choose which way the train will serve: it runs there non-stop. To a crowded station it is a relief train (one trip, then back to the depot); otherwise it starts its service from there |
| Faulty train | Drag it to the next station (`清客`), then drag it to the depot (`直飛回廠`) |
| Short turnback (青衣折返) | Drag a train onto Tsing Yi |
| Send a train to another station (飛站直去 / 掉頭直去) | Drag a running train onto any station of its line: it puts passengers off at the next station, then runs there empty and non-stop — turning round first if the station is behind it (three at a time) |
| Single-line working (單線雙程) | Drag a waiting train onto the open track |
| Hold / release | Tap a signal lamp (only in the emergency levels: typhoon, single-line working, 1998) |
| Wake a spare train | Drag the dimmed train stabled in the Tsing Yi siding onto a station |
| Emergency cross-line working (代行) | Drop a depot or siding train on a station that only the other line serves: a Tung Chung Line train then works the Airport Express, or the reverse |
| Alarm, platform-door fault | Tap the pulsing icon |
| Map | One finger pans, two fingers zoom, the corner button fits the whole line |

Beside each station, every line shows how many passengers are waiting in each direction: the small arrow
points the way they want to travel, and a train only picks up people going its way. Numbers follow real
orders of magnitude — a Tung Chung Line train carries about 2,500 people, an Airport Express train about 800,
and the Tung Chung Line has roughly six times the Airport Express's demand. Sunny Bay includes interchange
traffic for Disneyland, and AsiaWorld-Expo fills up when events end.

Score = passengers carried − service lapses − running cost. Every train out on the line costs money each second, so the best shift carries the most people with the fewest trains: drag a train onto the depot (`清客回廠`) to take it off when the line is quiet, and bring spares out when platforms fill. The middle of each car turns from pale through yellow to red as the train fills, and the chip at the bottom shows how passengers feel about the service and why.

Trains never collide: ATP brakes them behind the train ahead, red signals and locked junctions. You lose
points for overflowing platforms, for expresses stuck behind stopping trains on the shared Lantau Link, and
for incidents left unattended. The bar in the top pill is the star rating you are currently on course for.

Ten levels unlock in order; three specials based on real incidents
(1998, 2015, and the 2007/2015/2023 misroutes) unlock after level 5. `自由選關` on the level sheet opens everything.

The moon / sun button above the fit button (and the switch on the level sheet) changes between the night and daytime map.

Each level has an explicit goal — carry a number of passengers within the shift — shown on the level sheet and, live, in the top pill (`carried / next target`). The thin white mark on the bar is where you need to be by now for one star.

The Disneyland Resort Line runs by itself: a pink shuttle between Sunny Bay and Disneyland. People leaving the park reach Sunny Bay a shuttle-load at a time and change to the Tung Chung Line; part of every Tung Chung Line train changes for Disneyland.

Between Kowloon and Tsing Yi the Airport Express runs on the two centre tracks and the Tung Chung Line on the outer ones, where its platforms are. Tung Chung Line crossovers therefore cut across the express tracks and are locked like flat junctions.

Every shift has a clock (for example 05:45–08:45). Demand follows the time of day: volume rises into the morning and evening peaks, the morning tide runs towards Hong Kong and the evening tide back out, Disneyland fills in the morning and empties after the fireworks. With the map set to follow the time, it turns to daylight between dawn and dusk.

As in reality, the Lantau Link (Tsing Ma Bridge, Ma Wan viaduct, Kap Shui Mun Bridge) takes only one train in each direction at a time, first come first served, so trains queue for it at Tsing Yi and Sunny Bay.

Sunny Bay is built as in reality: Tung Chung Line trains call at platform loops while the Airport Express runs through on the two centre tracks and can overtake there.

## Offline

The game installs itself for offline play: on the first visit the service worker stores every file, and the
level sheet then shows 「已儲存到裝置，無網絡亦可遊玩」. After that it starts with no network, from the browser
or from the Home Screen. When online it checks for a newer version each time it opens.

An empty train running non-stop (a relief train, a train you dragged to another station, a train going back
to the depot) may use the Airport Express tracks, so it overtakes trains standing in the Tung Chung Line
platforms between Kowloon and Tsing Yi and at Sunny Bay.

## All-day mode, and more ways to direct trains

- **All-day mode** (`全日模式`, open from the start on every network): one shift from 05:30 to 01:00 in twenty
  minutes. Demand follows the clock, so the fleet has to grow for the two peaks and shrink in between and at night.
- **Tap a train** to see how many passengers are on board, how full it is, and how they are doing (how long it has
  been standing, an alarm, a fault).
- **A train running empty can be re-ordered at once**, including one on its way back to the depot: drag it to any
  station. If the station lies behind, it stops at the next platform and turns there.
- While you hover a station with a running train, the dotted line shows the whole way it would take, including where
  it turns: the crossover behind the next station, a turnback siding, or the terminus, whichever is quickest.
- The Disneyland Resort Line has two shuttles passing at a loop half-way, and AsiaWorld-Expo has a single platform.

## East Rail Line

The level sheet has a second line: the East Rail Line from Admiralty to Lo Wu, with the Lok Ma Chau spur.
It has eight levels and two specials (the 2019 Hung Hom derailment and the 2022 opening day of the
cross-harbour section).

- One fleet, two northern ends: blue trains run to Lo Wu, violet ones to Lok Ma Chau. Passengers at the shared
  stations board whichever comes. Drag a running train onto the other border station to change where it goes.
- Sha Tin has four platform tracks: a train arriving while another stands in the usual platform takes the other one.
- Mong Kok East and Tai Po Market have a middle platform track: drag a train there to turn it short, and a spare
  train can stand by in it.
- Sha Tin Racecourse sits on a loop that bypasses Fo Tan. It only opens on race-day levels; tap the levers north of
  Sha Tin and south of University to route each train via Fo Tan or via the Racecourse.
- Ho Tung Lau depot lies between the main line and the loop.
- Each train has a first class car, shown with a gold band.

The map is schematic: between Sha Tin and University the stations are drawn further apart than they are so the
depot and the loop fit at the game's exaggerated track spacing, and the phone view is tilted about 17° so the
whole line fills a tall screen. Train capacity (about 2,750) is derived from the published design capacity of
82,500 passengers an hour each way at about a train every two minutes; station demand is tuned for play rather
than taken from ridership figures.

## Tseung Kwan O Line

A third line on the level sheet: North Point to Po Lam with the LOHAS Park branch, five levels.

- Orange trains run to Po Lam and purple-blue ones to LOHAS Park, the colours of the platform indicator lights.
  Drag a running train onto the other terminus to send it there instead.
- The turnback siding in the tunnel west of Tiu Keng Leng turns trains short (`調景嶺折返`) and holds a spare.
- Tseung Kwan O depot lies beside the LOHAS Park branch. A Po Lam train leaves the depot towards Tiu Keng Leng and
  turns in the siding.
- The line is only about nine kilometres long, so its map is drawn 2.6 times larger than the others.

## Light Rail 614P / 615P

A fourth network: the Light Rail loop in Tuen Mun, four levels.

- 614P (gold, east side of town) and 615P (green, west side) both run between Tuen Mun Ferry Pier and Siu Hong. At
  either end a vehicle changes route number and carries on, so the pair works as one loop in both directions.
  The tag on each vehicle shows the route it is working.
- Grey vehicles belong to other routes that share the track (614, 615, 507, 610, 505). They cannot be controlled.
  They call at the stops and take up platform time, so putting too many vehicles out slows everyone down.
- One fleet, one depot chip. Drag a vehicle to the depot to take it off when the loop is crowded.

This network is schematic: stop positions are placed from memory of the town's layout, the other routes are
modelled only where they overlap these two, and the area is drawn 3.2 times larger than the heavy-rail maps.

## 赤鱲角空管 (air traffic control)

A second game at `atc/`, with its own Home Screen icon and its own progress. Two separate positions:

- **空中 (air)** — approach control on a radar map of the Pearl River mouth. Arrivals come in to four holding stacks.
  Drag one onto the airport and the runways open out: drop it on a runway and it takes the next landing slot (the
  preview shows the path and the seconds to landing), on a stack to hold, or on any empty spot to fly there, for
  instance round a thunderstorm. Departures wait as strips at the bottom: drag one onto a runway. Gaps depend on
  aircraft size (S = A380, H = heavy), so landing similar sizes together gets more out of a runway.
- **地面 (ground)** — surface movement on a schematic of the airfield. Drag an arrival to a stand group and a ready
  departure to a runway. Aircraft keep their distance and give way by themselves. Pushing back too many at once
  burns fuel in the queue; leaving aircraft on stands leaves arrivals nowhere to park.

Tap an alarm on an aircraft or runway to send help; tap any aircraft for its details. Nothing can collide: aircraft
sent too close together in the air climb clear by themselves, at a cost in points.

Three-runway use follows the Civil Aviation Department's description (north for arrivals, centre for departures, south
mixed). The stack names are real reporting points at schematic positions; coastlines, separations, taxiways, stand
numbers and traffic levels are simplified for play.

`npx tsx test/atc.ts [level id]` plays a level headlessly, idle and with the reference player.

## Layout of the code

```
src/game/mapdata.ts   coastlines, relief, city lights, airport (lon/lat → km)
src/game/mapdata-eal.ts  the same for the East Rail Line map
src/game/netkit.ts    toolkit for laying track: lanes, crossovers, termini, sidings, signals
src/game/network.ts   Airport Express + Tung Chung Line track graph; registry of networks
src/game/network-eal.ts  East Rail Line track graph
src/game/sim.ts       trains, ATP + interlocking, passengers, incidents, commands
src/game/levels.ts    the levels and specials of both lines
src/game/render.ts    canvas renderer (cached night map + live layer)
src/game/game.ts      camera, pointer input, frame loop
src/game/audio.ts     procedural Web Audio effects
src/App.tsx           glass HUD, level sheet, result card
src/atc/              the airport game: air.ts, ground.ts, field.ts (taxi graph), render.ts, game.ts
test/                 headless simulation: `npm run sim`, `npx tsx test/calibrate.ts`
```

`npm run sim` plays every level headlessly, once with no input and once with a simple reference bot, and
reports scores and the longest time any train stood still — useful when tuning levels.

This is an unofficial fan project and is not affiliated with MTR Corporation.

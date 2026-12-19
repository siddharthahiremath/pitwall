---
name: Pitwall Studio
description: A white race timing sheet with a 3D broadcast, circuit drawings and team telemetry.
colors:
  paper: "#fff"
  ink: "#101011"
  dim: "#66676b"
  edge: "#e7e8ea"
  wash: "#f4f5f6"
  red: "#f93718"
  active: "#c62b13"
typography:
  display:
    fontFamily: "Geist, Arial, sans-serif"
    fontSize: "clamp(52px, 6.6vw, 6rem)"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-.04em"
  headline:
    fontFamily: "Geist, Arial, sans-serif"
    fontSize: "clamp(36px, 3.7vw, 60px)"
    fontWeight: 650
    lineHeight: 1.1
    letterSpacing: "-.05em"
  title:
    fontFamily: "Geist, Arial, sans-serif"
    fontSize: "25px"
    fontWeight: 650
    lineHeight: 1.1
    letterSpacing: "-.05em"
  body:
    fontFamily: "Geist, Arial, sans-serif"
    fontSize: "16px"
    fontWeight: 470
    lineHeight: 1.4
    letterSpacing: "-.02em"
  label:
    fontFamily: "Geist, Arial, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.4
  editor:
    fontFamily: "Plex, ui-monospace, monospace"
    fontSize: "15px"
    lineHeight: 1.75
    letterSpacing: "0"
rounded:
  join: "7px"
  control: "8px"
spacing:
  edgePad: "clamp(20px, 5vw, 125px)"
  bar: "72px"
  strip: "60px"
components:
  join:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.join}"
    height: "52px"
    padding: "0 22px"
  primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "48px"
    padding: "0 17px"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "14px"
  navigation:
    height: "{spacing.bar}"
    textColor: "#5a5a60"
  driver-selected:
    backgroundColor: "{colors.wash}"
    textColor: "{colors.ink}"
    padding: "0 16px"
  chart-range:
    textColor: "{colors.dim}"
    height: "42px"
  circuit:
    backgroundColor: "{colors.paper}"
    height: "clamp(220px, 32vh, 420px)"
---

# Design System: Pitwall Studio

## Overview

**Creative North Star: "The Race Timing Sheet"**

Keep the circuit in sight while the order changes. White space and thin rules connect the broadcast, timing rows and telemetry. The eye can follow a team from its mark beside a driver to its line on a graph.

On the landing page the car itself supplies the movement. Plex characters draw NOVA in black and red on a 200 × 106 grid. It turns automatically once every 24 seconds, with no camera controls. Reduced motion holds the first frame.

**Key Characteristics:**
- One white surface with ruled rows
- Tabular figures and readable labels
- Circuit geometry and team colours

## Colors

### Primary

Use ink for high contrast actions and headings. Red marks current views, the final circuit sector and the full stop in the landing headline. The darker active red carries focus outlines and interactive text.

### Neutral

Paper runs edge to edge. Use dim for supporting labels, edge for separators and wash for selected drivers and the script editor.

**The Team Colour Rule.** Match the driver stripe, speed trace, standings bar and probability line to the same team colour. Keep the name visible alongside the mark.

## Typography

Geist carries headings, controls and tabular numbers. Use the display style for the landing invitation, headline for season pages and title for sections. The broadcast heading scales independently to keep the track visible.

Keep labels at 14px or larger and body copy at 16px. Plex aligns code with line numbers. At 790px and below, both grow to 16px.

## Layout

The landing page splits copy and car 40/60. Race fills the viewport below the header, with a timing column sized to `clamp(326px, 26vw, 440px)`. Place camera controls directly under the feed, then selected driver telemetry. Keep the map available if 3D fails.

Season pages centre within 1380px. Markets stacks the plot above the odds at 1000px. At 790px and below, put the circuit preview above the schedule and timing below telemetry. Navigation moves to the bottom on these working views. The landing page hides it.

## Elevation & Depth

**The Flat Surface Rule.** Separate adjacent data with a 1px rule. Keep shadows for floating controls and text over the broadcast.

The session menu uses `0 4px 24px #0002`. A full-height sheet opens from the right over a translucent backdrop with 3px blur.

## Shapes

Keep tables and plots square. Round form controls and filled buttons slightly. Use circles for tyre compounds, car pins and chart points. Draw circuit outlines with round caps and joins.

## Components

- **Actions.** The main landing action uses a taller black button with a moving arrow. On localhost, Race your own bot starts the sprint. Watch race pairs text with a play triangle. Sheet actions fill the available width and lighten on hover.
- **Navigation.** A 2px red line marks the current route, camera or chart range. A selector replaces camera tabs at 791–1070px and up to 690px.
- **Local sprint.** Keep the overhead replay and its timing together. Label both cars through the pass. Pair the first result with one suggested change, then show the difference from the previous run. Stack tuning below the track on mobile.
- **Timing.** Align position, driver, gap and tyre in four columns. The selected row adds a 3px inset team stripe. Keep the same alignment as positions change.
- **Circuit preview.** Reuse the schedule outline at full size on a 16px dot grid. A white marker completes a lap in 11 seconds when motion is enabled.
- **Markets.** Pair the scrubbable probability graph with a labelled legend. Dim other lines when a team is highlighted. Keep the graph when narrow screens lose the row sparklines.
- **Forms.** Place labels above bordered white account fields and report errors in dark red. The garage pairs a shaded editor with setup sliders and switches to tabs on narrow screens.

## Do's and Don'ts

### Do:
- **Do** keep keyboard focus visible with a 3px outline.
- **Do** preserve track previews when the schedule stacks.

### Don't:
- **Don't** enclose timing, season results or graphs in cards.
- **Don't** use emoji for controls or shrink labels below 14px.

# Pitwall Studio

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Racers write a Python bot for two cars. Spectators follow the field and individual cars.

## Product Purpose

Studio is the clickable design preview of Pitwall. Visitors can watch a simulated race without signing in. Racers can inspect their cars and try a script or setup in the garage.

## Operating Context

People follow positions and telemetry during a race, compare finishers and season points, preview circuits and explore probability by lap. The preview uses the existing mobile and desktop web stack.

## Capabilities and Constraints

Only Studio is in scope. Keep the main site and its live workflows intact. Studio uses sample races, local garage drafts and demo predictions. Account controls use Pitwall's existing API. Preserve the 3D broadcast, map fallback, camera controls, circuit previews and market graph.

## Brand Commitments

Preserve the white, card-free design with readable labels and no emoji. The signed-out page features a slow, automatically rotating ASCII car without view controls.

## Evidence on Hand

The sample season and timing records live in `static/fixtures`. Studio has nine circuit outlines and an ASCII animation generated from the NOVA model.

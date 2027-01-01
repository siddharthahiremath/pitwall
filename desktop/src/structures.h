#pragma once
#include "world.h"
// Everything big around the circuit: stands, pit building, paddock, bridge, gantry, screens, grass banks,
// fences, hedges and fields (town only with --town). masts: floodlight positions to stay clear of; places the
// TV cameras must avoid are added to it.
void buildStructures(const Track &t, World &w, std::vector<V3> &masts);
bool onStructure(
    const World &w, V3 p,
    float pad); // is this point (plus pad metres) inside something built here? used to keep trees out
bool onLane(const World &w, V3 p); // on a farm track?
void buildPeople(World &w); // the people collected in World::folk (marshals, photographers), with shadows at
                            // their feet; call last

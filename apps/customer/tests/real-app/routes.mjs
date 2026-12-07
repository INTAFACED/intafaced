/**
 * Main's look gate, run on a pull request from its own copy (look-pr.yml, "Take the gate from main"), imports the room
 * list from here; the list itself is the gate's own (tooling/ci/look-gate/rooms.mjs).
 */
export { sweepRoutes } from '../../../../tooling/ci/look-gate/rooms.mjs';

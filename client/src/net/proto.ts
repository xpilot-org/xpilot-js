// Constants of the XPilot 4.5.5 wire protocol (src/common/{pack,packet,setup,const,keys,rules}.h).
export const MAGIC = 0x4501f4ed;                 // classic 4.5.x protocol
export const NG_VERSION = 0x4f15;                // XPilot NG polygon protocol (4.F.1.5); TNG servers speak it too
export const versionMagic = (v: number) => (((v & 0xffff) << 16) | 0xf4ed) >>> 0;
export const E_VERSION = 0x0c;
export const MY_VERSION = 0x4501;
export const magicVersion = (m: number) => (m >>> 16) & 0xffff;

// contact-port (pack.h)
export const ENTER_GAME_pack = 0x00, ENTER_QUEUE_pack = 0x01, REPORT_STATUS_pack = 0x21, CONTACT_pack = 0x31;
export const CONTACT_STATUS: Record<number, string> = {
  0x00: "ok", 0x01: "not owner", 0x02: "game full", 0x03: "team full", 0x04: "team not set (pick a team)",
  0x05: "game locked", 0x07: "not found", 0x08: "name already in use", 0x09: "server socket error",
  0x0a: "invalid input", 0x0c: "incompatible version", 0x0d: "no such variable", 0x0e: "undefined",
};

// packet.h
export const PKT = {
  UNDEFINED: 0, VERIFY: 1, REPLY: 2, PLAY: 3, QUIT: 4, MESSAGE: 5, START: 6, END: 7, SELF: 8, DAMAGED: 9,
  CONNECTOR: 10, REFUEL: 11, SHIP: 12, ECM: 13, PAUSED: 14, ITEM: 15, MINE: 16, BALL: 17, MISSILE: 18, SHUTDOWN: 19,
  STRING: 20, DESTRUCT: 21, RADAR: 22, TARGET: 23, KEYBOARD: 24, SEEK: 25, SELF_ITEMS: 26, TEAM_SCORE: 27, PLAYER: 28, SCORE: 29,
  FUEL: 30, BASE: 31, CANNON: 32, LEAVE: 33, POWER: 34, POWER_S: 35, TURNSPEED: 36, TURNSPEED_S: 37, TURNRESISTANCE: 38, TURNRESISTANCE_S: 39,
  WAR: 40, MAGIC: 41, RELIABLE: 42, ACK: 43, FASTRADAR: 44, TRANS: 45, ACK_CANNON: 46, ACK_FUEL: 47, ACK_TARGET: 48, SCORE_OBJECT: 49,
  AUDIO: 50, TALK: 51, TALK_ACK: 52, TIME_LEFT: 53, LASER: 54, DISPLAY: 55, EYES: 56, SHAPE: 57, MOTD: 58, LOSEITEM: 59,
  APPEARING: 60, TEAM: 61, POLYSTYLE: 62, ACK_POLYSTYLE: 63,
  MODIFIERS: 68, FASTSHOT: 69, THRUSTTIME: 70, MODIFIERBANK: 71, SHIELDTIME: 72, POINTER_MOVE: 73, REQUEST_AUDIO: 74,
  ASYNC_FPS: 75, TIMING: 76, PHASINGTIME: 77, ROUNDDELAY: 78, WRECKAGE: 79, ASTEROID: 80, WORMHOLE: 81,
  FAILURE: 101, SUCCESS: 102, DEBRIS: 128,
} as const;

export const KEYBOARD_SIZE = 9;
export const DEBRIS_TYPES = 8 * 4 * 4;
export const BLOCK_SZ = 35;
export const RES = 128;
export const MIN_VIEW_SIZE = 384, MAX_VIEW_SIZE = 1024;
export const MAX_STATION_FUEL = 500 << 8;
export const TARGET_DAMAGE = 250 << 8;

// rules.h
export const MODE = { LIMITED_LIVES: 1 << 3, TIMING: 1 << 4, TEAM_PLAY: 1 << 8, WRAP_PLAY: 1 << 9 } as const;

// setup.h map block types
export const SETUP = {
  SPACE: 0, FILLED: 1, FILLED_NO_DRAW: 2, FUEL: 3, REC_RU: 4, REC_RD: 5, REC_LU: 6, REC_LD: 7,
  ACWISE_GRAV: 8, CWISE_GRAV: 9, POS_GRAV: 10, NEG_GRAV: 11, WORM_NORMAL: 12, WORM_IN: 13, WORM_OUT: 14,
  CANNON_UP: 15, CANNON_RIGHT: 16, CANNON_DOWN: 17, CANNON_LEFT: 18, SPACE_DOT: 19, TREASURE: 20,
  BASE_UP: 30, BASE_RIGHT: 40, BASE_DOWN: 50, BASE_LEFT: 60, TARGET: 70, CHECK: 80,
  ITEM_CONCENTRATOR: 110, DECOR_FILLED: 111, DECOR_RU: 112, DECOR_RD: 113, DECOR_LU: 114, DECOR_LD: 115,
  DECOR_DOT_FILLED: 116, DECOR_DOT_RU: 117, DECOR_DOT_RD: 118, DECOR_DOT_LU: 119, DECOR_DOT_LD: 120,
  UP_GRAV: 121, DOWN_GRAV: 122, RIGHT_GRAV: 123, LEFT_GRAV: 124, ASTEROID_CONCENTRATOR: 125,
} as const;

// keys.h (bit index into the 9-byte keyboard vector)
export const KEY = {
  LOCK_NEXT: 1, LOCK_PREV: 2, LOCK_CLOSE: 3, CHANGE_HOME: 4, SHIELD: 5, FIRE_SHOT: 6, FIRE_MISSILE: 7, FIRE_TORPEDO: 8,
  TOGGLE_NUCLEAR: 9, FIRE_HEAT: 10, DROP_MINE: 11, DETACH_MINE: 12, TURN_LEFT: 13, TURN_RIGHT: 14, SELF_DESTRUCT: 15,
  LOSE_ITEM: 16, PAUSE: 17, TANK_DETACH: 18, TANK_NEXT: 19, TANK_PREV: 20, TOGGLE_VELOCITY: 21, TOGGLE_CLUSTER: 22,
  SWAP_SETTINGS: 23, REFUEL: 24, CONNECTOR: 25, INCREASE_POWER: 26, DECREASE_POWER: 27, INCREASE_TURNSPEED: 28,
  DECREASE_TURNSPEED: 29, THRUST: 30, CLOAK: 31, ECM: 32, DROP_BALL: 33, TRANSPORTER: 34, TALK: 35, FIRE_LASER: 36,
  LOCK_NEXT_CLOSE: 37, TOGGLE_COMPASS: 38, TOGGLE_MINI: 39, TOGGLE_SPREAD: 40, TOGGLE_POWER: 41, TOGGLE_AUTOPILOT: 42,
  TOGGLE_LASER: 43, EMERGENCY_THRUST: 44, TRACTOR_BEAM: 45, PRESSOR_BEAM: 46, CLEAR_MODIFIERS: 47, SELECT_ITEM: 52,
  PHASING: 53, REPAIR: 54, TOGGLE_IMPLOSION: 55, REPROGRAM: 56, EMERGENCY_SHIELD: 61, HYPERJUMP: 62,
  DETONATE_MINES: 63, DEFLECTOR: 64,
} as const;

// The default ship (common/shipshape.c Default_ship) in the 0x3200 shape string format.
export const DEFAULT_SHIP = "(SH: 15,0 -9,8 -9,-8)(EN: -9,0)(MG: 15,0)(LL: -9,8)(RL: -9,-8)(MR: 15,0)";

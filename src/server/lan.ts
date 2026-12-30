import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

type Cards = NodeJS.Dict<NetworkInterfaceInfo[]>;

/** Network cards that only exist inside this computer, or that lead to a private tunnel. */
const VIRTUAL = /virtual|vethernet|vmware|vbox|hyper-v|wsl|docker|^br-|^veth|^virbr|tailscale|zerotier|wireguard|vpn|^tun|^tap|^utun|^wg/i;
const VIRTUAL_MACS = /^(00:15:5d|00:50:56|00:0c:29|0a:00:27|02:42)/i;
const WIRELESS = /wi-?fi|wlan|^wl|wireless/i;

/** Addresses under which other devices in the same network may find this computer, best guess first. */
export function lanAddresses(cards: Cards = networkInterfaces()): string[] {
  return Object.entries(cards)
    .flatMap(([name, all]) => (all ?? []).map((a) => ({ name, ...a })))
    .filter((a) => a.family === 'IPv4' && !a.internal && isPrivate(a.address))
    .map((a) => ({ address: a.address, doubt: (VIRTUAL.test(a.name) || VIRTUAL_MACS.test(a.mac) ? 2 : 0) + (WIRELESS.test(a.name) ? 0 : 1) }))
    .sort((a, b) => a.doubt - b.doubt)
    .map((a) => a.address);
}

const isPrivate = (address: string) => /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(address);

import type { Part, Skill, StationInfo } from '../types.ts';
import { StationTwin } from './station.ts';

/**
 * A made-up network on a real map: neighbourhoods of East Delhi, with invented partners,
 * technicians and numbers. Distances are roughly right. Nothing here is Battery Smart data.
 */
const DOCKS = StationTwin.dockIds(8);
const at = (id: string, name: string, partner: string, feeder: string, x: number, y: number, demandPerDay: number): StationInfo => ({
  id, name, partner, feeder, x, y, demandPerDay, docks: DOCKS,
});

export const STATIONS: readonly StationInfo[] = [
  at('LXN', 'Laxmi Nagar', 'Imran', 'North 1', 0, 0, 62),
  at('SKP', 'Shakarpur', 'Sunita', 'North 1', 0.3, -0.9, 48),
  at('NRV', 'Nirman Vihar', 'Harpreet', 'North 1', 1.2, -0.2, 52),
  at('PRV', 'Preet Vihar', 'Deepak', 'East 2', 1.9, 0.5, 50),
  at('KKD', 'Karkardooma', 'Shabana', 'East 2', 3, 1.5, 54),
  at('ANV', 'Anand Vihar', 'Rakesh', 'East 2', 4.4, 1.3, 64),
  at('GTC', 'Geeta Colony', 'Vinod', 'River 3', 0.2, 1.8, 50),
  at('GDN', 'Gandhi Nagar', 'Farida', 'River 3', -0.6, 2.6, 56),
  at('KRN', 'Krishna Nagar', 'Manoj', 'River 3', 1.6, 2.4, 50),
  at('PTG', 'Patparganj', 'Kavita', 'South 4', 2.2, -1.9, 46),
  at('VND', 'Vinod Nagar', 'Sanjay', 'South 4', 3.3, -1.7, 48),
  at('PDN', 'Pandav Nagar', 'Rehana', 'South 4', 0.9, -2, 44),
  at('MYV', 'Mayur Vihar', 'Joseph', 'South 4', 1.6, -3.6, 50),
  at('SHD', 'Shahdara', 'Balwinder', 'Ring 5', 2.5, 3.7, 60),
  at('VVK', 'Vivek Vihar', 'Neelam', 'Ring 5', 4.2, 3.2, 46),
];

export interface TechnicianSpec {
  id: string;
  name: string;
  x: number;
  y: number;
  skills: readonly Skill[];
  parts: Partial<Record<Part, number>>;
  /** Hours of the day at which the planned round passes. */
  rounds: readonly number[];
}

export const TECHNICIANS: readonly TechnicianSpec[] = [
  { id: 'T1', name: 'Arif', x: 0.8, y: 1.1, skills: ['electrical', 'charger'], parts: { charger: 1, plug: 2, cable: 1, switch: 1 }, rounds: [10.5, 16.5] },
  { id: 'T2', name: 'Pooja', x: 3.4, y: 0.4, skills: ['electrical', 'charger', 'battery'], parts: { charger: 2, plug: 1, cable: 1, tracker: 2 }, rounds: [11.5, 17] },
  { id: 'T3', name: 'Gurmeet', x: 1.4, y: -2.6, skills: ['charger', 'battery'], parts: { charger: 1, plug: 2, tracker: 1 }, rounds: [9.5, 15.5] },
  { id: 'T4', name: 'Salim', x: 3.1, y: 3, skills: ['electrical', 'battery'], parts: { cable: 1, switch: 2, tracker: 1 }, rounds: [12, 18] },
];

export const DRIVER_NAMES: readonly string[] = [
  'Raju', 'Asif', 'Mukesh', 'Santosh', 'Irfan', 'Lakshmi', 'Dinesh', 'Kamal', 'Wasim', 'Pappu', 'Sonu', 'Rekha',
  'Bablu', 'Naresh', 'Yusuf', 'Omkar', 'Tariq', 'Gita', 'Ramesh', 'Vikas', 'Nadeem', 'Suresh', 'Anwar', 'Meena',
];

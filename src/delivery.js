import { fail, string } from './domain.js';
import { INDIA_STATES } from './india-states.js';

// Orders are currently delivered in India. Store a canonical ten-digit mobile.
export function normalizeMobile(value) {
  const raw = string(value, 'mobile number', 30);
  if (!/^[+\d\s()-]+$/.test(raw)) fail('Enter a valid Indian mobile number');
  let digits = raw.replace(/[\s()-]/g, '');
  if (/^(\+91|91)\d{10}$/.test(digits)) digits = digits.slice(-10);
  else if (/^0\d{10}$/.test(digits)) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) fail('Enter a valid 10-digit Indian mobile number');
  return digits;
}
export function normalizeLocation(value) {
  if (value == null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) fail('Invalid delivery location');
  const { latitude, longitude, accuracy } = value;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100000)
    fail('Invalid delivery location. Capture your location again.');
  return { latitude, longitude, accuracy: Math.round(accuracy) };
}
export function deliveryAddress(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Delivery information is required');
  const text = (key, label, max, min = 1) => {
    const value = string(input[key], label, max);
    if (value.length < min || !/[\p{L}\p{N}]/u.test(value) || /[\u0000-\u001f\u007f]/u.test(value))
      fail(`Enter a valid ${label}`);
    return value;
  };
  const name = text('name', 'recipient name', 100, 2);
  if (!/^[\p{L}\p{M} .'-]+$/u.test(name) || !/\p{L}/u.test(name)) fail('Enter a valid recipient name');
  const pin = text('pin', 'PIN code', 6);
  if (!/^[1-9]\d{5}$/.test(pin)) fail('Enter a valid 6-digit Indian PIN code');
  const email = string(input.email ?? '', 'email', 254, false);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter a valid email address');
  const city = text('city', 'city or town', 100, 2);
  const stateInput = text('state', 'state', 100, 2);
  const state = INDIA_STATES.find(s => s.toLowerCase() === stateInput.toLowerCase());
  if (!state) fail('Select a valid Indian state or union territory');
  if (![city, state].every(v => /\p{L}/u.test(v))) fail('Enter a valid city and state');
  const location = normalizeLocation(input.location);
  return { name, phone: normalizeMobile(input.phone), email,
    address: text('address', 'house, plot or street address', 180, 3),
    area: text('area', 'area or village', 120, 2), city, state, pin,
    instructions: string(input.instructions ?? '', 'delivery notes', 300, false),
    ...(location ? { location } : {}) };
}

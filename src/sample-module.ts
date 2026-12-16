import { ModuleDefinition } from './schema';

export const SAMPLE_MODULE_ID = 'sample-location-weather';

export const SAMPLE_MODULE: ModuleDefinition = {
  schemaVersion: 1,
  id: SAMPLE_MODULE_ID,
  name: 'Example: Location weather',
  description: 'Reads weather_place, weather_latitude, and weather_longitude from the note, saves inline edits back to those properties, and fetches current weather from Open-Meteo without an API key.',
  view: {
    html: [
      '<div class="sample-weather">',
      '<div class="sample-weather-head">',
      '<div>',
      '<div class="sample-weather-title">Weather from note properties</div>',
      '<div class="sample-weather-subtitle">Edit the inputs to store values in this note. Weather loads automatically from Open-Meteo (no API key needed).</div>',
      '</div>',
      '<button type="button" data-action="fetch" data-source="Open-Meteo">Refresh</button>',
      '</div>',
      '<div class="sample-weather-fields">',
      '<label>Place<input type="text" data-bind="weather_place" placeholder="Beijing" /></label>',
      '<label>Latitude<input type="number" step="0.0001" min="-90" max="90" data-bind="weather_latitude" placeholder="39.9042" /></label>',
      '<label>Longitude<input type="number" step="0.0001" min="-180" max="180" data-bind="weather_longitude" placeholder="116.4074" /></label>',
      '</div>',
      '<p class="sample-weather-hint" data-if-not="weather_latitude">Enter a latitude and longitude to save them in the note and enable the weather request.</p>',
      '<div class="sample-weather-stats">',
      '<div class="sample-weather-stat"><span>Temperature</span><strong><span data-bind="net:Open-Meteo:current.temperature_2m"></span><small>°C</small></strong></div>',
      '<div class="sample-weather-stat"><span>Humidity</span><strong><span data-bind="net:Open-Meteo:current.relative_humidity_2m"></span><small>%</small></strong></div>',
      '<div class="sample-weather-stat"><span>Wind</span><strong><span data-bind="net:Open-Meteo:current.wind_speed_10m"></span><small>km/h</small></strong></div>',
      '</div>',
      '</div>'
    ].join(''),
    css: [
      '.sample-weather { display: flex; flex-direction: column; gap: 12px; padding: 14px; border: 1px solid var(--background-modifier-border); border-radius: var(--radius-l); background: var(--background-primary); color: var(--text-normal); }',
      '.sample-weather-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }',
      '.sample-weather-title { font-size: 1.05em; font-weight: 600; }',
      '.sample-weather-subtitle { margin-top: 3px; color: var(--text-muted); font-size: var(--font-ui-smaller); line-height: 1.4; }',
      '.sample-weather-fields { display: grid; grid-template-columns: 1.4fr 1fr 1fr; gap: 10px; }',
      '.sample-weather-fields label { display: flex; flex-direction: column; gap: 4px; color: var(--text-muted); font-size: var(--font-ui-smaller); }',
      '.sample-weather-fields input { width: 100%; }',
      '.sample-weather-hint { margin: 0; color: var(--text-muted); font-size: var(--font-ui-smaller); }',
      '.sample-weather-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }',
      '.sample-weather-stat { display: flex; flex-direction: column; gap: 3px; padding: 10px; border-radius: var(--radius-m); background: var(--background-secondary); }',
      '.sample-weather-stat span { color: var(--text-muted); font-size: var(--font-ui-smaller); }',
      '.sample-weather-stat strong { font-size: 1.35em; font-variant-numeric: tabular-nums; }',
      '.sample-weather-stat strong span { color: var(--text-accent); font-size: 1em; }',
      '.sample-weather-stat small { margin-left: 3px; color: var(--text-muted); font-size: var(--font-ui-smaller); font-weight: 400; }',
      '.sample-weather button { flex-shrink: 0; }',
      '@media (max-width: 560px) { .sample-weather-fields, .sample-weather-stats { grid-template-columns: 1fr; } }'
    ].join(' ')
  },
  active: true,
  externalData: {
    purpose: 'Show the current weather for the latitude and longitude saved in this note.',
    sources: [
      {
        name: 'Open-Meteo',
        endpoint: 'https://api.open-meteo.com/v1/forecast',
        method: 'GET',
        sends: ['weather_latitude', 'weather_longitude'],
        receives: ['current.temperature_2m', 'current.relative_humidity_2m', 'current.wind_speed_10m'],
        params: {
          latitude: '{note.weather_latitude}',
          longitude: '{note.weather_longitude}',
          current: 'temperature_2m,relative_humidity_2m,wind_speed_10m',
          timezone: 'auto'
        },
        auth: null
      }
    ],
    refresh: { onOpen: true, minIntervalSeconds: 60 }
  }
};

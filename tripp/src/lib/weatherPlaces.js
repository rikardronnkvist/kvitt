const EARTH_RADIUS_METERS = 6_371_008.8;
const MAX_DISTANCE_METERS = 1_000;
export const MAX_WEATHER_PLACES = 3;
const radians = (degrees) => degrees * Math.PI / 180;

export function getOverviewWeatherPlace(places) {
  return places.find((place) => place.is_main && place.show_weather);
}

function distanceMeters(a, b) {
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = radians(b.lng - a.lng);
  const haversine = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export function groupWeatherPlaces(places) {
  const selected = places.filter((place) => place.show_weather);
  const visited = new Set();
  const groups = [];
  for (let i = 0; i < selected.length; i += 1) {
    if (visited.has(i)) continue;
    const members = [i];
    visited.add(i);
    for (let current = 0; current < members.length; current += 1) {
      for (let candidate = 0; candidate < selected.length; candidate += 1) {
        if (!visited.has(candidate) && distanceMeters(selected[members[current]], selected[candidate]) <= MAX_DISTANCE_METERS) {
          visited.add(candidate);
          members.push(candidate);
        }
      }
    }
    groups.push(members.sort((a, b) => a - b).map((index) => selected[index]));
  }
  return groups;
}

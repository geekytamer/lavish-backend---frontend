import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/**
 * OpenStreetMap with round dots (free, no key). `points`: [{id, lat, lng,
 * tone: 'brand'|'danger'|'success', label}]. Fits all the dots in view.
 */
export function LiveMap({ points = [], height = 260, onPick }) {
  const box = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const pickRef = useRef(onPick);
  useEffect(() => { pickRef.current = onPick; }, [onPick]);

  useEffect(() => {
    if (!box.current || map.current) return undefined;
    map.current = L.map(box.current, { zoomControl: true, attributionControl: true, scrollWheelZoom: false })
      .setView([23.588, 58.3829], 11); // Muscat
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = null; };
  }, []);

  const key = points.map((p) => `${p.id}:${p.lat}:${p.lng}:${p.tone}`).join('|');
  useEffect(() => {
    if (!map.current || !layer.current) return;
    layer.current.clearLayers();
    const colors = { brand: '#9255c8', danger: '#c2410c', success: '#2f6b4f', ink: '#141210' };
    const valid = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    valid.forEach((p) => {
      const c = colors[p.tone] || colors.brand;
      const m = L.circleMarker([p.lat, p.lng], { radius: 8, color: '#fff', weight: 3, fillColor: c, fillOpacity: 1 });
      if (p.label) m.bindTooltip(p.label);
      if (pickRef.current) m.on('click', () => pickRef.current?.(p.id));
      m.addTo(layer.current);
    });
    if (valid.length === 1) map.current.setView([valid[0].lat, valid[0].lng], 14);
    else if (valid.length > 1) map.current.fitBounds(valid.map((p) => [p.lat, p.lng]), { padding: [30, 30], maxZoom: 14 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return <div ref={box} className="live-map" style={{ height }} />;
}

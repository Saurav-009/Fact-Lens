/**
 * IndiaMap.tsx — D3-powered India state map with geographic hotspot pins.
 *
 * Anti-flicker design:
 *  - GeoJSON map is drawn ONCE on mount and cached — never redrawn on hotspot change
 *  - Hotspot pin positions are re-projected when `hotspots` prop changes
 *  - ResizeObserver redraws map AND re-projects pins on container resize
 */
import { useEffect, useRef, useState } from 'react'
import * as d3 from 'd3'
import type { FeatureCollection, Geometry, GeoJsonProperties } from 'geojson'

export interface MapHotspot {
  label: string
  colorHex: string
  pingClass: string    // tailwind bg-* class for ping animation
  claim: string
  lng: number
  lat: number
  url?: string         // optional: direct link to source article
}

interface IndiaMapProps {
  hotspots: MapHotspot[]
  onHotspotClick?: (hotspot: MapHotspot) => void
}

// Primary + fallback GeoJSON URLs for India states
const GEOJSON_URLS = [
  'https://raw.githubusercontent.com/geohacker/india/master/state/india_state.geojson',
  'https://raw.githubusercontent.com/datameet/maps/master/States/india-states.geojson',
]

// Module-level GeoJSON cache — fetched only once per page lifecycle
let _geoJsonCache: FeatureCollection<Geometry, GeoJsonProperties> | null = null
let _geoJsonPromise: Promise<FeatureCollection<Geometry, GeoJsonProperties>> | null = null

function loadGeoJSON() {
  if (_geoJsonCache)  return Promise.resolve(_geoJsonCache)
  if (_geoJsonPromise) return _geoJsonPromise
  _geoJsonPromise = (async () => {
    for (const url of GEOJSON_URLS) {
      try {
        const res = await fetch(url)
        if (res.ok) {
          _geoJsonCache = await res.json()
          return _geoJsonCache!
        }
      } catch { /* try next */ }
    }
    throw new Error('Could not load India GeoJSON')
  })()
  return _geoJsonPromise
}

function makeProjection(W: number, H: number) {
  return d3.geoMercator()
    .center([82.5, 22.8])
    .scale(W * 1.08)
    .translate([W / 2, H / 2])
}

export default function IndiaMap({ hotspots, onHotspotClick }: IndiaMapProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const svgRef       = useRef<SVGSVGElement>(null)

  const [projectedPins, setProjectedPins] = useState<{ x: number; y: number }[]>([])
  const [activePin,     setActivePin]     = useState<number | null>(null)
  const [loadError,     setLoadError]     = useState(false)

  // Keep latest hotspots in a ref so the draw function always has them
  const hotspotsRef = useRef<MapHotspot[]>(hotspots)
  hotspotsRef.current = hotspots

  // ── Project hotspot coords → pixel positions ────────────────────────────────
  // Called when hotspots OR container size changes (cheap, no network)
  function projectPins(W: number, H: number) {
    const projection = makeProjection(W, H)
    setProjectedPins(
      hotspotsRef.current.map(h => {
        const [px, py] = projection([h.lng, h.lat]) ?? [0, 0]
        return { x: px, y: py }
      })
    )
  }

  // ── Draw D3 SVG map — runs ONCE on mount ────────────────────────────────────
  // If container resizes, reinitialises SVG and re-projects pins
  useEffect(() => {
    let destroyed = false

    async function drawMap() {
      const container = containerRef.current
      const svgEl     = svgRef.current
      if (!container || !svgEl) return

      const W = container.clientWidth  || 600
      const H = container.clientHeight || 700

      const projection = makeProjection(W, H)
      const pathGen    = d3.geoPath().projection(projection)
      const svg        = d3.select(svgEl)

      svg.selectAll('*').remove()
      svg.attr('width', W).attr('height', H)

      // Defs: glow filter
      const defs   = svg.append('defs')
      const filter = defs.append('filter')
        .attr('id', 'map-glow').attr('x', '-20%').attr('y', '-20%')
        .attr('width', '140%').attr('height', '140%')
      filter.append('feGaussianBlur').attr('stdDeviation', '2.5').attr('result', 'coloredBlur')
      const feMerge = filter.append('feMerge')
      feMerge.append('feMergeNode').attr('in', 'coloredBlur')
      feMerge.append('feMergeNode').attr('in', 'SourceGraphic')

      // Radar rings
      const cx = W / 2, cy = H / 2
      ;[W * 0.18, W * 0.34, W * 0.50].forEach(r => {
        svg.append('circle')
          .attr('cx', cx).attr('cy', cy).attr('r', r)
          .attr('fill', 'none')
          .attr('stroke', 'rgba(0,210,210,0.08)')
          .attr('stroke-width', 1)
      })

      // India GeoJSON states
      try {
        const geojson = await loadGeoJSON()
        if (destroyed) return  // component unmounted while fetching
        const g = svg.append('g').attr('class', 'states')
        g.selectAll<SVGPathElement, GeoJsonProperties>('path')
          .data(geojson.features)
          .join('path')
          .attr('d', d => pathGen(d as any) ?? '')
          .attr('fill', 'rgba(0,210,210,0.13)')
          .attr('stroke', '#22d3ee')
          .attr('stroke-width', 0.85)
          .attr('filter', 'url(#map-glow)')
          .on('mouseover', function () { d3.select(this).attr('fill', 'rgba(0,210,210,0.24)') })
          .on('mouseout',  function () { d3.select(this).attr('fill', 'rgba(0,210,210,0.13)') })
      } catch {
        if (!destroyed) setLoadError(true)
        return
      }

      // Project pins after map is drawn
      projectPins(W, H)
    }

    drawMap()

    const ro = new ResizeObserver(() => {
      const container = containerRef.current
      if (!container) return
      const W = container.clientWidth  || 600
      const H = container.clientHeight || 700
      const svgEl = svgRef.current
      if (svgEl) {
        d3.select(svgEl).attr('width', W).attr('height', H)
      }
      projectPins(W, H)
    })
    if (containerRef.current) ro.observe(containerRef.current)

    return () => {
      destroyed = true
      ro.disconnect()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []) // ← EMPTY DEPS: map SVG is drawn exactly ONCE

  // ── Re-project pins when hotspots prop changes ─────────────────────────────
  // This is cheap (no network) and only touches pin positions, not the SVG map
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const W = container.clientWidth  || 600
    const H = container.clientHeight || 700
    projectPins(W, H)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotspots]) // ← Only re-project when hotspots changes, no map redraw

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden">
      {/* D3 SVG — map state paths, rendered once */}
      <svg ref={svgRef} className="absolute inset-0 w-full h-full" />

      {loadError && (
        <div className="absolute inset-0 flex items-center justify-center">
          <p className="text-cyan-400/60 text-xs text-center px-8">Map data loading… Check connection.</p>
        </div>
      )}

      {/* React hotspot pins — positioned from D3 projection output */}
      {projectedPins.map((pin, i) => (
        <div
          key={`pin-${hotspots[i]?.lng}-${hotspots[i]?.lat}`}
          className="absolute z-10 cursor-pointer group"
          style={{ left: pin.x, top: pin.y, transform: 'translate(-50%, -50%)' }}
          onMouseEnter={() => setActivePin(i)}
          onMouseLeave={() => setActivePin(null)}
          onClick={() => onHotspotClick?.(hotspots[i])}
        >
          <span
            className="animate-ping absolute inline-flex h-6 w-6 rounded-full opacity-55"
            style={{ backgroundColor: hotspots[i]?.colorHex, top: '-3px', left: '-3px' }}
          />
          <span
            className="relative inline-flex h-5 w-5 rounded-full border-2 border-white/80 shadow-lg"
            style={{ backgroundColor: hotspots[i]?.colorHex }}
          />
          {activePin === i && (
            <div className="absolute z-20 bottom-8 left-1/2 -translate-x-1/2 w-56 bg-white/95 backdrop-blur-sm p-3 rounded-xl shadow-2xl border border-slate-200 whitespace-normal">
              <p className="text-[9px] font-black text-primary uppercase tracking-widest mb-1">
                {hotspots[i]?.label}
              </p>
              <p className="text-xs font-semibold text-on-surface leading-tight mb-2">
                {hotspots[i]?.claim}
              </p>
              {onHotspotClick && (
                <p className="text-[10px] font-bold text-primary flex items-center gap-1">
                  <span className="material-symbols-outlined text-[11px]">open_in_new</span>
                  Click to open article
                </p>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

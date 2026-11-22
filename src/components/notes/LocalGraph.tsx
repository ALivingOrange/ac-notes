import { useLiveQuery } from 'dexie-react-hooks';
import { useId } from 'react';
import { getBacklinks, getOutgoingLinks } from '../../db/linkIndex';
import type { CampaignMap, LinkRef, Note } from '../../db/schema';
import { buildLocalGraph, CROWDED_NEIGHBORS, layoutLocalGraph, type PlacedNode } from '../../lib/localGraph';
import { mapHref, noteHref } from '../../lib/routes';

const WIDTH = 320;
const HEIGHT = 260;
const MAX_LABEL = 18;

interface LocalGraphProps {
  target: LinkRef;
  notesById: ReadonlyMap<string, Note>;
  mapsById: ReadonlyMap<string, CampaignMap>;
}

function shorten(title: string): string {
  return title.length > MAX_LABEL ? `${title.slice(0, MAX_LABEL - 1)}…` : title;
}

function GraphNodeView({ placed, center }: { placed: PlacedNode; center?: boolean }) {
  const { node } = placed;
  const body = (
    <>
      <title>{node.title}</title>
      <circle className="local-graph-dot" cx={placed.x} cy={placed.y} r={center ? 12 : 8} />
      <text className="local-graph-label" x={placed.x} y={placed.y + (center ? 26 : 21)} textAnchor="middle">
        {shorten(node.title)}
      </text>
    </>
  );
  const className = `local-graph-node local-graph-node-${node.color}${center ? ' local-graph-center' : ''}`;
  if (node.color === 'broken') return <g className={className}>{body}</g>;
  return (
    <a className={className} href={node.kind === 'note' ? noteHref(node.id) : mapHref(node.id)}>
      {body}
    </a>
  );
}

/** The note and what links to it or from it, one step out. Updates live. */
export function LocalGraph({ target, notesById, mapsById }: LocalGraphProps) {
  const headingId = useId();
  const rows = useLiveQuery(
    async () => ({
      outgoing: await getOutgoingLinks(target.kind, target.id),
      incoming: await getBacklinks(target.kind, target.id),
    }),
    [target.kind, target.id],
  );
  if (!rows) return null;

  const graph = buildLocalGraph(target, rows.outgoing, rows.incoming, notesById, mapsById);
  if (graph.neighbors.length === 0) return null;
  const placed = layoutLocalGraph(graph, WIDTH, HEIGHT);
  const crowded = graph.neighbors.length > CROWDED_NEIGHBORS;

  return (
    <section className="local-graph" aria-labelledby={headingId}>
      <h2 id={headingId}>
        All Links ( <span className="local-graph-fancy">Fancy</span> ){' '}
        <span className="count">{graph.neighbors.length}</span>
      </h2>
      <svg
        className={crowded ? 'local-graph-svg local-graph-crowded' : 'local-graph-svg'}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        width="100%"
        aria-label={`Notes and maps connected to ${graph.center.title}`}
      >
        {placed.neighbors.map((p) => (
          <line
            key={`edge:${p.node.kind}:${p.node.id}`}
            className="local-graph-edge"
            x1={placed.center.x}
            y1={placed.center.y}
            x2={p.x}
            y2={p.y}
          />
        ))}
        {placed.neighbors.map((p) => (
          <GraphNodeView key={`${p.node.kind}:${p.node.id}`} placed={p} />
        ))}
        <GraphNodeView placed={placed.center} center />
      </svg>
    </section>
  );
}

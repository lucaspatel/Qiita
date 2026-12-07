import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { featureTableAnswer } from '$lib/featureTable.fixture';
import { parseFeatureTable } from '$lib/featureTable';
// The BIOM writer starts a worker on import; nothing here downloads.
vi.mock('$lib/miint/biom', () => ({ downloadBiom: vi.fn() }));
import FeatureTableGrid from './FeatureTableGrid.svelte';

const table = parseFeatureTable(
  featureTableAnswer(
    { taxonomy: { name: 'gg2-mini', version: '1' }, samples: [{ export_id: 'QM1', biosample: 'QB1' }] },
    [
      { sample: 'QM1', feature: 'QF1', value: 9, sequence: 'AAAACCCCGGGG', md5: null, ranks: { domain: 'd__Bacteria', genus: 'g__Bacteroides', species: 's__Bacteroides vulgatus' } },
      { sample: 'QM1', feature: 'QF2', value: 5, sequence: 'TTTTGGGGCCCC', md5: null, ranks: { domain: 'd__Bacteria', genus: 'g__Prevotella' } }
    ]
  )
);

describe('FeatureTableGrid', () => {
  it('labels classified features by their deepest taxon, abbreviated, and filters them by lineage or sequence', async () => {
    render(FeatureTableGrid, { table, idHeader: 'Sample', name: 't' });
    expect(screen.getByText('B. vulgatus')).toBeInTheDocument();
    expect(screen.getByText('Prevotella')).toBeInTheDocument();
    const box = screen.getByRole('textbox', { name: 'Filter features' });
    await userEvent.type(box, 'prevotella');
    expect(screen.queryByText('B. vulgatus')).not.toBeInTheDocument();
    expect(screen.getByText('Prevotella')).toBeInTheDocument();
    expect(screen.getByText(/1 of 2/)).toBeInTheDocument();
    await userEvent.clear(box);
    await userEvent.type(box, 'AAAACC');
    expect(screen.getByText('B. vulgatus')).toBeInTheDocument();
    expect(screen.queryByText('Prevotella')).not.toBeInTheDocument();
  });
});

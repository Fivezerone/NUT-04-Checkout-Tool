import svgA from './nutriscore-a.svg?raw'
import svgB from './nutriscore-b.svg?raw'
import svgC from './nutriscore-c.svg?raw'
import svgD from './nutriscore-d.svg?raw'
import svgE from './nutriscore-e.svg?raw'
import packManifest from './manifest.json'

export type OfficialNutriGrade = 'A' | 'B' | 'C' | 'D' | 'E'

export const NUTRISCORE_PACK_META = packManifest

export const NUTRISCORE_GRADE_META: Record<
  OfficialNutriGrade,
  {
    bgVar: string
    onVar: string
    label: string
    description: string
    svg: string
  }
> = {
  A: {
    bgVar: 'var(--sem-grade-a)',
    onVar: 'var(--sem-on-grade-a)',
    label: 'A',
    description: 'Highest nutritional quality',
    svg: svgA,
  },
  B: {
    bgVar: 'var(--sem-grade-b)',
    onVar: 'var(--sem-on-grade-b)',
    label: 'B',
    description: 'High nutritional quality',
    svg: svgB,
  },
  C: {
    bgVar: 'var(--sem-grade-c)',
    onVar: 'var(--sem-on-grade-c)',
    label: 'C',
    description: 'Moderate nutritional quality',
    svg: svgC,
  },
  D: {
    bgVar: 'var(--sem-grade-d)',
    onVar: 'var(--sem-on-grade-d)',
    label: 'D',
    description: 'Lower nutritional quality',
    svg: svgD,
  },
  E: {
    bgVar: 'var(--sem-grade-e)',
    onVar: 'var(--sem-on-grade-e)',
    label: 'E',
    description: 'Lowest nutritional quality',
    svg: svgE,
  },
}

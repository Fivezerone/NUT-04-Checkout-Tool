// src/ui/src/app/components/ui/GradeBadge.tsx
// Nutri-Score Grade A-E Badge Component (§4.3 / §5.3 / Decision §5.7 #3)
// Consumes SVG graphic pack from src/shared/assets/nutriscore and CSS variables (zero hex literals).

import type { FunctionComponent } from 'preact';
import { Info } from 'lucide-react';
import {
  NUTRISCORE_GRADE_META,
  type OfficialNutriGrade,
} from '../../../../../shared/assets/nutriscore';
import type { ScoringStatus } from '../../lib/nutriscore';

export type NutriGrade = 'a' | 'b' | 'c' | 'd' | 'e' | 'A' | 'B' | 'C' | 'D' | 'E';

interface GradeBadgeProps {
  grade: NutriGrade | 'UNKNOWN' | null | undefined;
  scoringStatus?: ScoringStatus;
  size?: 'sm' | 'md' | 'lg';
  showScale?: boolean;
  showGraphic?: boolean;
  className?: string;
}

const ALL_GRADES: OfficialNutriGrade[] = ['A', 'B', 'C', 'D', 'E'];

export const GradeBadge: FunctionComponent<GradeBadgeProps> = ({
  grade,
  scoringStatus,
  size = 'md',
  showScale = false,
  showGraphic = false,
  className = '',
}) => {
  const normalized =
    grade && typeof grade === 'string' && grade.toUpperCase() !== 'UNKNOWN'
      ? (grade.toUpperCase() as OfficialNutriGrade)
      : null;
  const gradeInfo =
    normalized && normalized in NUTRISCORE_GRADE_META && scoringStatus !== 'insufficient_data' && scoringStatus !== 'not_attempted'
      ? NUTRISCORE_GRADE_META[normalized]
      : null;

  const sizeClasses = {
    sm: 'text-xs px-2 py-0.5 min-w-[24px] min-h-[24px]',
    md: 'text-sm px-2.5 py-1 min-w-[32px] min-h-[28px]',
    lg: 'text-lg px-3.5 py-1.5 min-w-[42px] min-h-[36px] font-bold',
  }[size];

  if (showGraphic && normalized && gradeInfo) {
    return (
      <span
        className={`inline-flex items-center [&>svg]:h-9 [&>svg]:w-auto ${className}`}
        dangerouslySetInnerHTML={{ __html: gradeInfo.svg }}
      />
    );
  }

  if (showScale) {
    return (
      <div
        className={`inline-flex items-center gap-1 p-1 bg-surface rounded-md border border-border-subtle shadow-sm ${className}`}
        role="group"
        aria-label={`Nutri-Score Scale, current grade ${normalized || 'Unscored'}`}
      >
        {ALL_GRADES.map((g) => {
          const isActive = g === normalized;
          const info = NUTRISCORE_GRADE_META[g];
          return (
            <span
              key={g}
              style={{
                backgroundColor: isActive ? info.bgVar : 'var(--sem-surface-muted)',
                color: isActive ? info.onVar : 'var(--sem-muted-foreground)',
              }}
              className={`inline-flex items-center justify-center font-bold rounded transition-transform ${
                isActive ? 'scale-110 shadow-sm z-10 px-2.5 py-1 text-sm' : 'px-1.5 py-0.5 text-xs opacity-80'
              }`}
              aria-current={isActive ? 'true' : undefined}
            >
              {g}
            </span>
          );
        })}
      </div>
    );
  }

  if (!gradeInfo) {
    if (scoringStatus === 'insufficient_data') {
      return (
        <span
          className={`inline-flex items-center justify-center gap-1 font-semibold rounded bg-surface text-strong border border-border-control ${sizeClasses} ${className}`}
          aria-label="Limited nutritional info"
        >
          <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Limited Info</span>
        </span>
      );
    }

    return (
      <span
        className={`inline-flex items-center justify-center font-semibold rounded bg-surface-muted text-muted-foreground border border-border-subtle ${sizeClasses} ${className}`}
        aria-label="Product Unscored"
      >
        —
      </span>
    );
  }

  return (
    <span
      style={{ backgroundColor: gradeInfo.bgVar, color: gradeInfo.onVar }}
      className={`inline-flex items-center justify-center font-bold rounded shadow-sm ${sizeClasses} ${className}`}
      aria-label={`Nutri-Score Grade ${normalized}: ${gradeInfo.description}`}
      title={`Nutri-Score ${normalized} — ${gradeInfo.description}`}
    >
      {normalized}
    </span>
  );
};

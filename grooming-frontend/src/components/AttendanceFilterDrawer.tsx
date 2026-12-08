import DateRangeFilter from './DateRangeFilter';
import FilterPopover, { FILTER_SELECT, FilterField } from './FilterPopover';
import {
  ESCALATION_FILTER_OPTIONS,
  STATUS_FILTER_OPTIONS,
  type DatePreset,
  type DateRange,
  type EscalationFilter,
} from '../attendanceFilters';
import type { AttendanceStatus } from '../types';

interface AttendanceFilterDrawerProps {
  open: boolean;
  onClose: () => void;
  preset: DatePreset;
  range: DateRange;
  today: string;
  onRangeChange: (preset: DatePreset, range: DateRange) => void;
  college: string;
  colleges: string[];
  onCollegeChange: (value: string) => void;
  role: string;
  roles: string[];
  onRoleChange: (value: string) => void;
  status: AttendanceStatus | '';
  onStatusChange: (value: AttendanceStatus | '') => void;
  escalation: EscalationFilter;
  onEscalationChange: (value: EscalationFilter) => void;
  onClearAll: () => void;
  matchCount: number;
}

export default function AttendanceFilterDrawer({
  open,
  onClose,
  preset,
  range,
  today,
  onRangeChange,
  college,
  colleges,
  onCollegeChange,
  role,
  roles,
  onRoleChange,
  status,
  onStatusChange,
  escalation,
  onEscalationChange,
  onClearAll,
  matchCount,
}: AttendanceFilterDrawerProps) {
  const activeCount = [college, role, status, escalation].filter(Boolean).length;

  return (
    <FilterPopover
      open={open}
      onClose={onClose}
      titleId="attendance-filters-title"
      activeCount={activeCount}
      onClearAll={onClearAll}
      applyLabel={`Show ${matchCount} ${matchCount === 1 ? 'record' : 'records'}`}
    >
      <FilterField label="Date" as="div">
        <DateRangeFilter preset={preset} range={range} today={today} onChange={onRangeChange} />
      </FilterField>

      <FilterField label="Institute">
        <select value={college} onChange={(event) => onCollegeChange(event.target.value)} className={FILTER_SELECT}>
          <option value="">All institutes</option>
          {colleges.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </FilterField>

      <div className="grid grid-cols-2 gap-3">
        <FilterField label="Role">
          <select value={role} onChange={(event) => onRoleChange(event.target.value)} className={FILTER_SELECT}>
            <option value="">All roles</option>
            {roles.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </FilterField>

        <FilterField label="Status">
          <select
            value={status}
            onChange={(event) => onStatusChange(event.target.value as AttendanceStatus | '')}
            className={FILTER_SELECT}
          >
            <option value="">All statuses</option>
            {STATUS_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </FilterField>
      </div>

      <FilterField label="Escalation">
        <select
          value={escalation}
          onChange={(event) => onEscalationChange(event.target.value as EscalationFilter)}
          className={FILTER_SELECT}
        >
          <option value="">All instructors</option>
          {ESCALATION_FILTER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </FilterField>
    </FilterPopover>
  );
}

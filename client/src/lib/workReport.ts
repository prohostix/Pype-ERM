/** Menu ids of the Work Report screens */
export const WORK_REPORT_TAB = 'work_report';
export const MY_PERFORMANCE_TAB = 'my_performance';

/** Teams whose own figures can be worked out from their records */
export const hasMyPerformance = (role?: string): boolean => /^(sales|ops_|finance|collections)/.test(role || '');

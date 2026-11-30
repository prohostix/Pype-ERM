// Sales staff other than the Sales Admin (and sales sub-department managers, who get the admin view)
export const isSalesUser = (user: any): boolean => {
  if (!user) return false;
  if (user.role === 'sales' || user.role === 'sales_sub_admin') return true;
  const dept = user.department || user.departmentId;
  return user.role === 'employee' && !user.subDepartmentId && dept?.type === 'sales';
};

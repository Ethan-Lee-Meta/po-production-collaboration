export function customerRowClassName(
  customerId: string,
  editingCustomerId: string | null,
): string {
  return `admin-customer-row${customerId === editingCustomerId ? " is-editing" : ""}`;
}

export function isCustomerRowActivationKey(key: string): boolean {
  return key === "Enter" || key === " ";
}

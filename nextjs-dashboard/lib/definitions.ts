// This file contains type definitions for your data.
// It describes the shape of the data, and what data type each property should accept.
// For simplicity of teaching, we're manually defining these types.
// However, these types are generated automatically if you're using an ORM such as Prisma.
export type User = {
  id: string;
  name: string;
  email: string;
  password: string;
};

export type Customer = {
  id: string;
  name: string;
  email: string;
  image_url: string;
};

export type Invoice = {
  id: string;
  customer_id: string;
  amount: number;
  date: string;
  // In TypeScript, this is called a string union type.
  // It means that the "status" property can only be one of the two strings: 'pending' or 'paid'.
  status: 'pending' | 'paid';
};

export type Revenue = {
  month: string;
  revenue: number;
};

export type LatestInvoice = {
  id: string;
  name: string;
  image_url: string;
  email: string;
  amount: string;
};

// The database returns a number for amount, but we later format it to a string with the formatCurrency function
export type LatestInvoiceRaw = Omit<LatestInvoice, 'amount'> & {
  amount: number;
};

export type InvoicesTable = {
  id: string;
  customer_id: string;
  name: string;
  email: string;
  image_url: string;
  date: string;
  amount: number;
  status: 'pending' | 'paid';
};

export type CustomersTableType = {
  id: string;
  name: string;
  email: string;
  image_url: string;
  total_invoices: number;
  total_pending: number;
  total_paid: number;
};

export type FormattedCustomersTable = {
  id: string;
  name: string;
  email: string;
  image_url: string;
  total_invoices: number;
  total_pending: string;
  total_paid: string;
};

export type CustomerField = {
  id: string;
  name: string;
};

export type InvoiceForm = {
  id: string;
  customer_id: string;
  amount: number;
  status: 'pending' | 'paid';
};

export type BirthdayCustomer = {
  name: string;
  birth: string;
  phone: string;
};

export type EventRecord = {
  name: string;
  phone: string;
  engine: string;
  location?: string;
  notes?: string;
  date: string;
  status?: string;
  source?: string;
};

export type RepairOrderRecord = {
  no: number;
  customer: string;
  phone: string;
  nik: string;
  engine: string;
  roNumber: string;
  ahass: string;
  date: string;
  job: string;
  status: 'Belum Dicek' | 'Sudah Dicek' | 'Sesuai' | 'Tidak Sesuai' | 'Perlu Review';
  cost: number;
};

export type LcrRecord = {
  name: string;
  phone: string;
  nik: string;
  motor: string;
  district: string;
  status: string;
  contact: string;
  result: string;
  date: string;
};

export type H2Record = {
  name: string;
  phone: string;
  motor?: string;
  contact?: string;
  progress?: string;
  prospek?: string;
  next?: string;
  date?: string;
  engine?: string;
};

export type H3Record = {
  name: string;
  phone: string;
  part?: string;
  qty?: number;
  price?: number;
  total?: number;
  date?: string;
};

export type H3ActivateRecord = {
  name: string;
  phone: string;
  contact: string;
  deal?: string;
  date: string;
  h23Match: 'both' | 'phone' | 'name' | 'conflict' | 'none' | 'not_compared';
};

export type BirthdayFuRecord = {
  name: string;
  phone: string;
  contact: string;
  deal: string;
  date: string;
};

export type UploadHistoryRecord = {
  date: string;
  type: string;
  count: number;
  status: string;
};

export type IntegratedRecord = {
  name: string;
  phone: string;
  engine: string;
  source: string;
  date: string;
};

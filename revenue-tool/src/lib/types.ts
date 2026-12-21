// Shared domain types. Dates are ISO strings "YYYY-MM-DD" (JST calendar dates).

export type BookingStatus = "confirmed" | "cancelled" | "other";
export type BookingSource = "beds24" | "report5";

export interface Room {
  id: string;
  propertyName: string;
  roomName: string;
  /** Display label, e.g. "Villa Fukugi" or "オーシャンフロントYAMAKAWA / 4B" */
  label: string;
  beds24RoomId: number | null;
  /** First date the room counts toward occupancy (null = first night seen in data). */
  activeFrom: string | null;
  minPrice: number | null;
  maxPrice: number | null;
}

export interface Booking {
  id: string;
  source: BookingSource;
  externalRef: string;
  roomId: string;
  status: BookingStatus;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  /** Gross booking amount (予約総額, 価格列). */
  price: number;
  /** OTA / site commission (手数料列). */
  fee: number;
  channel: string;
  /** When the booking was made; null when unknown (report5 has no booking date). */
  bookedAt: string | null;
  /** Owner stay / maintenance block (売り止め with price 0). */
  isBlock: boolean;
}

export interface RoomPrice {
  roomId: string;
  date: string;
  price: number | null;
  available: boolean | null;
}

export interface Dataset {
  rooms: Room[];
  bookings: Booking[];
  prices: RoomPrice[];
  demo: boolean;
  lastSync: string | null;
}

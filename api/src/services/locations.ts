export interface StoredLocation {
  lat: number;
  lng: number;
  accuracy_m?: number;
  /** When the phone took the reading (or when we received it, if it did not say). */
  captured_at: string;
  received_at: string;
}

/**
 * Last known location per person, in memory (hackathon).
 * A fall uses this value and must show how old it is (docs/23-phone-connection.md).
 */
export class LocationStore {
  private byPerson = new Map<string, StoredLocation>();

  set(personId: string, location: StoredLocation): void {
    this.byPerson.set(personId, location);
  }

  get(personId: string): StoredLocation | undefined {
    return this.byPerson.get(personId);
  }

  /** Forgets the person's last location (the phone stopped sharing). */
  delete(personId: string): void {
    this.byPerson.delete(personId);
  }
}

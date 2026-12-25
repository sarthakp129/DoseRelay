CREATE TABLE clinics (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (btrim(name) <> ''),
    district text NOT NULL CHECK (btrim(district) <> ''),
    location text NOT NULL CHECK (btrim(location) <> ''),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX clinics_district_location_idx ON clinics (district, location);

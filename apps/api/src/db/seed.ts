import { loadConfig } from '../config/env.js';
import { hashPassword } from '../utils/crypto.js';
import { DbClient } from './client.js';
import { runMigrations } from './migrate.js';

export const SEED_IDS = {
  users: {
    admin: '11111111-1111-4111-8111-111111111101',
    doctorMaya: '11111111-1111-4111-8111-111111111102',
    doctorArjun: '11111111-1111-4111-8111-111111111103',
    nurseClaire: '11111111-1111-4111-8111-111111111104',
    labSam: '11111111-1111-4111-8111-111111111105',
    receptionNina: '11111111-1111-4111-8111-111111111106',
    billingOmar: '11111111-1111-4111-8111-111111111107',
    patientAlex: '11111111-1111-4111-8111-111111111108',
    patientPriya: '11111111-1111-4111-8111-111111111109',
    patientLucas: '11111111-1111-4111-8111-111111111110'
  },
  departments: {
    cardiology: '22222222-2222-4222-8222-222222222201',
    internalMed: '22222222-2222-4222-8222-222222222202',
    diagnostics: '22222222-2222-4222-8222-222222222203'
  },
  providers: {
    doctorMaya: '33333333-3333-4333-8333-333333333301',
    doctorArjun: '33333333-3333-4333-8333-333333333302',
    nurseClaire: '33333333-3333-4333-8333-333333333303',
    labSam: '33333333-3333-4333-8333-333333333304'
  },
  patients: {
    alex: '44444444-4444-4444-8444-444444444401',
    priya: '44444444-4444-4444-8444-444444444402',
    lucas: '44444444-4444-4444-8444-444444444403'
  },
  appointments: {
    alexCompleted: '55555555-5555-4555-8555-555555555501',
    alexUpcoming: '55555555-5555-4555-8555-555555555502',
    priyaUpcoming: '55555555-5555-4555-8555-555555555503',
    lucasCheckedIn: '55555555-5555-4555-8555-555555555504'
  },
  encounters: {
    alexEncounter: '66666666-6666-4666-8666-666666666601',
    lucasEncounter: '66666666-6666-4666-8666-666666666602'
  },
  labOrders: {
    alexLipid: '77777777-7777-4777-8777-777777777701',
    lucasCbc: '77777777-7777-4777-8777-777777777702'
  },
  invoices: {
    alexInvoice: '88888888-8888-4888-8888-888888888801'
  }
} as const;

export const DEMO_PASSWORD = 'MediCore!2026';

export async function seedSyntheticData(db: DbClient): Promise<void> {
  const existing = await db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
  if (Number(existing.rows[0]?.count || 0) > 0) {
    return;
  }

  const pwHash = hashPassword(DEMO_PASSWORD);

  await db.withTransaction(async (tx) => {
    const users = [
      [SEED_IDS.users.admin, 'admin@medicore.local', 'Evelyn Vance', 'admin', '+1-555-0100'],
      [SEED_IDS.users.doctorMaya, 'dr.maya@medicore.local', 'Dr. Maya Lin', 'doctor', '+1-555-0101'],
      [SEED_IDS.users.doctorArjun, 'dr.arjun@medicore.local', 'Dr. Arjun Patel', 'doctor', '+1-555-0102'],
      [SEED_IDS.users.nurseClaire, 'nurse.claire@medicore.local', 'Claire Brooks RN', 'nurse', '+1-555-0103'],
      [SEED_IDS.users.labSam, 'lab.sam@medicore.local', 'Sam Rivera MLT', 'lab_tech', '+1-555-0104'],
      [SEED_IDS.users.receptionNina, 'reception.nina@medicore.local', 'Nina Gomez', 'receptionist', '+1-555-0105'],
      [SEED_IDS.users.billingOmar, 'billing.omar@medicore.local', 'Omar Hassan', 'billing_officer', '+1-555-0106'],
      [SEED_IDS.users.patientAlex, 'patient.alex@medicore.local', 'Alex Mercer', 'patient', '+1-555-0201'],
      [SEED_IDS.users.patientPriya, 'patient.priya@medicore.local', 'Priya Nair', 'patient', '+1-555-0202'],
      [SEED_IDS.users.patientLucas, 'patient.lucas@medicore.local', 'Lucas Reed', 'patient', '+1-555-0203']
    ];

    for (const [id, email, fullName, role, phone] of users) {
      await tx.query(
        `INSERT INTO users (id, email, password_hash, full_name, role, phone)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [id, email, pwHash, fullName, role, phone]
      );
    }

    const depts = [
      [SEED_IDS.departments.cardiology, 'CARD', 'Cardiology & Vascular Care', 'Floor 3 - West', 'America/New_York'],
      [SEED_IDS.departments.internalMed, 'IMED', 'Internal Medicine', 'Floor 2 - East', 'Asia/Kolkata'],
      [SEED_IDS.departments.diagnostics, 'LABS', 'Clinical Pathology & Diagnostics', 'Floor 1 - North', 'America/New_York']
    ];
    for (const [id, code, name, floor, tz] of depts) {
      await tx.query(
        `INSERT INTO departments (id, code, name, floor, timezone)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO NOTHING`,
        [id, code, name, floor, tz]
      );
    }

    const providers = [
      [SEED_IDS.providers.doctorMaya, SEED_IDS.users.doctorMaya, SEED_IDS.departments.cardiology, 'MD-SYN-88401', 'Cardiology', 'doctor', 'America/New_York', 220.0],
      [SEED_IDS.providers.doctorArjun, SEED_IDS.users.doctorArjun, SEED_IDS.departments.internalMed, 'MD-SYN-88402', 'Internal Medicine', 'doctor', 'Asia/Kolkata', 180.0],
      [SEED_IDS.providers.nurseClaire, SEED_IDS.users.nurseClaire, SEED_IDS.departments.cardiology, 'RN-SYN-55101', 'Cardiac Triage', 'nurse', 'America/New_York', 0.0],
      [SEED_IDS.providers.labSam, SEED_IDS.users.labSam, SEED_IDS.departments.diagnostics, 'LT-SYN-33101', 'Hematology & Chemistry', 'lab_tech', 'America/New_York', 0.0]
    ];
    for (const [id, userId, deptId, license, specialty, staffType, tz, fee] of providers) {
      await tx.query(
        `INSERT INTO providers (id, user_id, department_id, license_number, specialty, staff_type, timezone, consultation_fee)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [id, userId, deptId, license, specialty, staffType, tz, fee]
      );
    }

    // Weekly Mon-Fri availability for doctors (0=Sun..6=Sat)
    let schedIdx = 1;
    for (const provId of [SEED_IDS.providers.doctorMaya, SEED_IDS.providers.doctorArjun]) {
      for (let day = 0; day <= 6; day++) {
        if (day === 0 || day === 6) continue;
        const schedId = `33333333-9999-4333-8333-${String(schedIdx++).padStart(12, '0')}`;
        await tx.query(
          `INSERT INTO provider_schedules (id, provider_id, day_of_week, start_time, end_time, slot_minutes)
           VALUES ($1, $2, $3, '08:00', '17:00', 30)
           ON CONFLICT DO NOTHING`,
          [schedId, provId, day]
        );
      }
    }

    const patients = [
      [
        SEED_IDS.patients.alex,
        SEED_IDS.users.patientAlex,
        'MRN-2026-0001',
        'Alex Mercer',
        '1988-04-12',
        'male',
        '+1-555-0201',
        'patient.alex@medicore.local',
        '101 Synthetic Oak Ave, Boston, MA',
        'Jordan Mercer (+1-555-0299)',
        JSON.stringify(['Penicillin']),
        SEED_IDS.providers.doctorMaya,
        'America/New_York'
      ],
      [
        SEED_IDS.patients.priya,
        SEED_IDS.users.patientPriya,
        'MRN-2026-0002',
        'Priya Nair',
        '1993-09-23',
        'female',
        '+1-555-0202',
        'patient.priya@medicore.local',
        '204 Synthetic Cedar Ln, Austin, TX',
        'Rohan Nair (+1-555-0288)',
        JSON.stringify(['Sulfa drugs']),
        SEED_IDS.providers.doctorArjun,
        'Asia/Kolkata'
      ],
      [
        SEED_IDS.patients.lucas,
        SEED_IDS.users.patientLucas,
        'MRN-2026-0003',
        'Lucas Reed',
        '1979-11-05',
        'male',
        '+1-555-0203',
        'patient.lucas@medicore.local',
        '350 Synthetic Pine St, Chicago, IL',
        'Elena Reed (+1-555-0277)',
        JSON.stringify([]),
        SEED_IDS.providers.doctorMaya,
        'America/Chicago'
      ]
    ];
    for (const p of patients) {
      await tx.query(
        `INSERT INTO patients (
          id, user_id, mrn, full_name, date_of_birth, sex, phone, email,
          address, emergency_contact, allergies, primary_provider_id, timezone, is_synthetic
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,TRUE)
        ON CONFLICT (id) DO NOTHING`,
        p
      );
    }

    // Default consent matrix per synthetic patient
    const consentScopes: Array<[string, string, boolean]> = [
      ['CLINICAL_RECORD_ACCESS', 'doctor', true],
      ['CLINICAL_RECORD_ACCESS', 'nurse', true],
      ['LAB_RESULT_SHARE', 'doctor', true],
      ['LAB_RESULT_SHARE', 'lab_tech', true],
      ['BILLING_SUMMARY_SHARE', 'billing_officer', true],
      ['FHIR_EXTERNAL_EXPORT', 'fhir_exchange', true],
      ['SMS_EMAIL_NOTIFICATIONS', 'notification_service', true]
    ];
    let cIdx = 1;
    for (const [patientKey, patientId] of Object.entries(SEED_IDS.patients)) {
      for (const [scope, granteeRole, defaultGranted] of consentScopes) {
        // Make Priya revoke FHIR_EXTERNAL_EXPORT by default to demonstrate consent gating out of the box!
        const granted = patientKey === 'priya' && scope === 'FHIR_EXTERNAL_EXPORT' ? false : defaultGranted;
        const cid = `44444444-9999-4444-8444-${String(cIdx++).padStart(12, '0')}`;
        await tx.query(
          `INSERT INTO consents (id, patient_id, scope, grantee_role, granted, granted_by_user_id, reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT DO NOTHING`,
          [
            cid,
            patientId,
            scope,
            granteeRole,
            granted,
            SEED_IDS.users.admin,
            granted ? 'Initial synthetic patient onboarding consent' : 'Patient opted out of external FHIR export'
          ]
        );
      }
    }

    const now = Date.now();
    const hour = 3600 * 1000;
    const dayMs = 24 * hour;

    const appts = [
      [
        SEED_IDS.appointments.alexCompleted,
        SEED_IDS.patients.alex,
        SEED_IDS.providers.doctorMaya,
        SEED_IDS.departments.cardiology,
        new Date(now - 2 * dayMs).toISOString(),
        new Date(now - 2 * dayMs + 30 * 60 * 1000).toISOString(),
        'America/New_York',
        'COMPLETED',
        'Annual synthetic cardiovascular wellness check',
        new Date(now - 2 * dayMs - 10 * 60 * 1000).toISOString(),
        SEED_IDS.users.receptionNina
      ],
      [
        SEED_IDS.appointments.alexUpcoming,
        SEED_IDS.patients.alex,
        SEED_IDS.providers.doctorMaya,
        SEED_IDS.departments.cardiology,
        new Date(now + 1 * dayMs).toISOString(),
        new Date(now + 1 * dayMs + 30 * 60 * 1000).toISOString(),
        'America/New_York',
        'SCHEDULED',
        'Follow-up lipid panel review',
        null,
        SEED_IDS.users.patientAlex
      ],
      [
        SEED_IDS.appointments.priyaUpcoming,
        SEED_IDS.patients.priya,
        SEED_IDS.providers.doctorArjun,
        SEED_IDS.departments.internalMed,
        new Date(now + 2 * dayMs).toISOString(),
        new Date(now + 2 * dayMs + 30 * 60 * 1000).toISOString(),
        'Asia/Kolkata',
        'SCHEDULED',
        'Routine internal medicine checkup',
        null,
        SEED_IDS.users.receptionNina
      ],
      [
        SEED_IDS.appointments.lucasCheckedIn,
        SEED_IDS.patients.lucas,
        SEED_IDS.providers.doctorMaya,
        SEED_IDS.departments.cardiology,
        new Date(now - 1 * hour).toISOString(),
        new Date(now - 30 * 60 * 1000).toISOString(),
        'America/Chicago',
        'IN_PROGRESS',
        'Blood pressure monitoring and CBC review',
        new Date(now - 72 * 60 * 1000).toISOString(),
        SEED_IDS.users.receptionNina
      ]
    ];

    for (const a of appts) {
      await tx.query(
        `INSERT INTO appointments (
          id, patient_id, provider_id, department_id, starts_at, ends_at,
          patient_timezone, status, reason, checked_in_at, created_by_user_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (id) DO NOTHING`,
        a
      );
    }

    await tx.query(
      `INSERT INTO encounters (
        id, appointment_id, patient_id, provider_id, department_id, status,
        chief_complaint, vitals, clinical_notes, started_at, completed_at, signed_at, signed_by_user_id
      ) VALUES ($1,$2,$3,$4,$5,'SIGNED',$6,$7::jsonb,$8,$9,$10,$11,$12)
      ON CONFLICT (id) DO NOTHING`,
      [
        SEED_IDS.encounters.alexEncounter,
        SEED_IDS.appointments.alexCompleted,
        SEED_IDS.patients.alex,
        SEED_IDS.providers.doctorMaya,
        SEED_IDS.departments.cardiology,
        'Synthetic routine blood pressure and cholesterol evaluation',
        JSON.stringify({ bpSystolic: 124, bpDiastolic: 78, heartRate: 68, tempC: 36.7, spo2: 99 }),
        'Synthetic clinical note: Patient feeling well. Reviewed home BP log and ordered fasting lipid panel.',
        new Date(now - 2 * dayMs).toISOString(),
        new Date(now - 2 * dayMs + 28 * 60 * 1000).toISOString(),
        new Date(now - 2 * dayMs + 35 * 60 * 1000).toISOString(),
        SEED_IDS.users.doctorMaya
      ]
    );

    await tx.query(
      `INSERT INTO encounters (
        id, appointment_id, patient_id, provider_id, department_id, status,
        chief_complaint, vitals, clinical_notes, started_at
      ) VALUES ($1,$2,$3,$4,$5,'IN_PROGRESS',$6,$7::jsonb,$8,$9)
      ON CONFLICT (id) DO NOTHING`,
      [
        SEED_IDS.encounters.lucasEncounter,
        SEED_IDS.appointments.lucasCheckedIn,
        SEED_IDS.patients.lucas,
        SEED_IDS.providers.doctorMaya,
        SEED_IDS.departments.cardiology,
        'Synthetic mild dizziness and follow-up CBC check',
        JSON.stringify({ bpSystolic: 132, bpDiastolic: 84, heartRate: 74, tempC: 36.8, spo2: 98 }),
        'Synthetic triage complete. Awaiting CBC lab verification.',
        new Date(now - 55 * 60 * 1000).toISOString()
      ]
    );

    await tx.query(
      `INSERT INTO diagnoses (id, encounter_id, patient_id, recorded_by_provider_id, icd10_code, description, severity, is_primary)
       VALUES ($1,$2,$3,$4,'Z00.00','Synthetic general adult medical examination without abnormal findings','mild',TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [
        '66666666-7777-4666-8666-666666666601',
        SEED_IDS.encounters.alexEncounter,
        SEED_IDS.patients.alex,
        SEED_IDS.providers.doctorMaya
      ]
    );

    await tx.query(
      `INSERT INTO medication_orders (
        id, encounter_id, patient_id, prescriber_provider_id, medication_name,
        dosage_value, dosage_unit, frequency, duration_days, route, instructions, status, issued_at
      ) VALUES ($1,$2,$3,$4,'Synthetic Atorvastatin Calcium',20,'mg','Once daily at bedtime',30,'oral','Take with water; synthetic educational prescription','ISSUED',$5)
      ON CONFLICT (id) DO NOTHING`,
      [
        '66666666-8888-4666-8666-666666666601',
        SEED_IDS.encounters.alexEncounter,
        SEED_IDS.patients.alex,
        SEED_IDS.providers.doctorMaya,
        new Date(now - 2 * dayMs + 30 * 60 * 1000).toISOString()
      ]
    );

    await tx.query(
      `INSERT INTO lab_orders (
        id, encounter_id, patient_id, ordering_provider_id, test_code, test_name,
        priority, specimen_id, status, ordered_at, collected_at, verified_at
      ) VALUES ($1,$2,$3,$4,'2093-3','Total Cholesterol (Synthetic)','routine','SPEC-SYN-1001','VERIFIED',$5,$6,$7)
      ON CONFLICT (id) DO NOTHING`,
      [
        SEED_IDS.labOrders.alexLipid,
        SEED_IDS.encounters.alexEncounter,
        SEED_IDS.patients.alex,
        SEED_IDS.providers.doctorMaya,
        new Date(now - 2 * dayMs + 20 * 60 * 1000).toISOString(),
        new Date(now - 2 * dayMs + 50 * 60 * 1000).toISOString(),
        new Date(now - 2 * dayMs + 140 * 60 * 1000).toISOString()
      ]
    );

    await tx.query(
      `INSERT INTO lab_results (
        id, lab_order_id, patient_id, technician_user_id, measured_value, unit,
        reference_low, reference_high, abnormal_flag, notes, verified_by_user_id, recorded_at, verified_at
      ) VALUES ($1,$2,$3,$4,186.5,'mg/dL',125.0,200.0,'NORMAL','Synthetic assay within target range',$5,$6,$7)
      ON CONFLICT (id) DO NOTHING`,
      [
        '77777777-8888-4777-8777-777777777701',
        SEED_IDS.labOrders.alexLipid,
        SEED_IDS.patients.alex,
        SEED_IDS.users.labSam,
        SEED_IDS.users.labSam,
        new Date(now - 2 * dayMs + 120 * 60 * 1000).toISOString(),
        new Date(now - 2 * dayMs + 140 * 60 * 1000).toISOString()
      ]
    );

    await tx.query(
      `INSERT INTO lab_orders (
        id, encounter_id, patient_id, ordering_provider_id, test_code, test_name,
        priority, specimen_id, status, ordered_at, collected_at
      ) VALUES ($1,$2,$3,$4,'718-7','Hemoglobin (Synthetic CBC)','urgent','SPEC-SYN-1002','ANALYZING',$5,$6)
      ON CONFLICT (id) DO NOTHING`,
      [
        SEED_IDS.labOrders.lucasCbc,
        SEED_IDS.encounters.lucasEncounter,
        SEED_IDS.patients.lucas,
        SEED_IDS.providers.doctorMaya,
        new Date(now - 45 * 60 * 1000).toISOString(),
        new Date(now - 25 * 60 * 1000).toISOString()
      ]
    );

    await tx.query(
      `INSERT INTO invoices (
        id, invoice_number, patient_id, encounter_id, line_items, subtotal, tax_amount,
        total_amount, paid_amount, status, issued_by_user_id, due_date
      ) VALUES ($1,'INV-SYN-2026-0001',$2,$3,$4::jsonb,265.00,0.00,265.00,265.00,'PAID',$5,CURRENT_DATE + 14)
      ON CONFLICT (id) DO NOTHING`,
      [
        SEED_IDS.invoices.alexInvoice,
        SEED_IDS.patients.alex,
        SEED_IDS.encounters.alexEncounter,
        JSON.stringify([
          { code: 'CPT-99213-SYN', description: 'Cardiology Consultation (Synthetic)', amount: 220.0 },
          { code: 'LAB-2093-3-SYN', description: 'Lipid Panel Assay (Synthetic)', amount: 45.0 }
        ]),
        SEED_IDS.users.billingOmar
      ]
    );

    await tx.query(
      `INSERT INTO notifications (
        id, recipient_user_id, patient_id, channel, recipient_address, template_name,
        subject, body, status, attempts, idempotency_key, sent_at
      ) VALUES ($1,$2,$3,'email','patient.alex@medicore.local','APPOINTMENT_CONFIRMED',
        'MediCore Synthetic Appointment Confirmed','Your cardiology appointment with Dr. Maya Lin is scheduled.','SENT',1,'seed-notif-1',NOW())
      ON CONFLICT (id) DO NOTHING`,
      [
        '99999999-9999-4999-8999-999999999901',
        SEED_IDS.users.patientAlex,
        SEED_IDS.patients.alex
      ]
    );

    await tx.query(
      `INSERT INTO audit_logs (
        id, request_id, actor_user_id, actor_role, action, resource_type, resource_id,
        patient_id, outcome, status_code, reason, ip_address, metadata
      ) VALUES ($1,'seed-init-001',$2,'admin','SYSTEM_SEED','database','initial-seed',NULL,'ALLOWED',200,'Seeded synthetic MediCore dataset','127.0.0.1','{"synthetic":true}'::jsonb)
      ON CONFLICT (id) DO NOTHING`,
      ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', SEED_IDS.users.admin]
    );
  });
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('seed.ts')) {
  const config = loadConfig();
  const db = new DbClient(config);
  runMigrations(db)
    .then(() => seedSyntheticData(db))
    .then(async () => {
      console.log('Synthetic database seed completed.');
      await db.close();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await db.close();
      process.exit(1);
    });
}

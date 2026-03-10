from datetime import datetime, timezone
from bson import ObjectId
from fastapi import APIRouter, HTTPException, UploadFile, File, Depends, Form
import csv
try:
    import openpyxl
    _HAS_OPENPYXL = True
except Exception:
    _HAS_OPENPYXL = False
from pymongo.errors import ServerSelectionTimeoutError
import os
from pathlib import Path
import shutil
from typing import List
import uuid
from fastapi.responses import JSONResponse

from app.database import get_db
from app.schemas import (
    BatchAddStudentsRequest,
    ClassCreate,
    ClassResponse,
    UpdateEnrollmentRequest,
)

router = APIRouter()

UPLOAD_DIR = Path(__file__).resolve().parent.parent.parent / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


def _parse_file_to_rows(file_path: Path) -> list[dict]:
    """Parse CSV/XLSX file into list of row dicts with lowercase keys."""
    ext = os.path.splitext(str(file_path))[1].lower()
    rows = []
    if ext == ".csv":
        with open(file_path, newline='', encoding='utf-8') as fh:
            sample = fh.read(4096)
            fh.seek(0)
            try:
                has_header = csv.Sniffer().has_header(sample)
            except csv.Error:
                has_header = False
            fh.seek(0)
            if has_header:
                reader = csv.DictReader(fh)
                for r in reader:
                    rows.append({k.strip().lower(): str(v).strip() if v else '' for k, v in r.items() if k})
            else:
                reader = csv.reader(fh)
                for row in reader:
                    if row:
                        rows.append({f"col_{i}": str(v).strip() for i, v in enumerate(row)})
    elif ext == ".xlsx":
        if not _HAS_OPENPYXL:
            raise HTTPException(status_code=500, detail="openpyxl required for .xlsx files.")
        wb = openpyxl.load_workbook(file_path, read_only=True, data_only=True)
        ws = wb[wb.sheetnames[0]]
        raw_rows = list(ws.iter_rows(values_only=True))
        if not raw_rows:
            return []
        first = raw_rows[0]
        is_header = any(
            cell and isinstance(cell, str) and
            any(kw in cell.lower() for kw in ['email', 'name', 'id', 'grade', 'gpa', 'attend', 'score'])
            for cell in first
        )
        if is_header:
            headers = [str(cell).strip().lower() if cell else f"col_{i}" for i, cell in enumerate(first)]
            for r in raw_rows[1:]:
                row_dict = {}
                for i, val in enumerate(r):
                    key = headers[i] if i < len(headers) else f"col_{i}"
                    row_dict[key] = str(val).strip() if val is not None else ''
                if any(v for v in row_dict.values()):
                    rows.append(row_dict)
        else:
            for r in raw_rows:
                row_dict = {f"col_{i}": str(v).strip() if v is not None else '' for i, v in enumerate(r)}
                if any(v for v in row_dict.values()):
                    rows.append(row_dict)
    return rows


def _find_column(keys, keywords):
    """Find first key containing any of the keywords."""
    for key in keys:
        for kw in keywords:
            if kw in key:
                return key
    return None


def _build_full_name(row, keys):
    """Build a full name from first/middle/last name columns, or a single name column."""
    first_col = _find_column(keys, ['first name', 'first_name', 'firstname', 'fname'])
    middle_col = _find_column(keys, ['middle ini', 'middle name', 'middle_name', 'middlename', 'mname'])
    last_col = _find_column(keys, ['last name', 'last_name', 'lastname', 'lname', 'surname'])
    if first_col or last_col:
        parts = []
        if first_col:
            parts.append(row.get(first_col, '').strip())
        if middle_col:
            parts.append(row.get(middle_col, '').strip())
        if last_col:
            parts.append(row.get(last_col, '').strip())
        full = ' '.join(p for p in parts if p)
        return full or None
    # Fallback: single "name" column
    name_col = _find_column(keys, ['name'])
    if name_col:
        return row.get(name_col, '').strip() or None
    return None


# --- Upload gradesheet/attendance/classlist for a class ---
@router.post("/{class_id}/upload", status_code=201)
async def upload_class_files(
    class_id: str,
    files: List[UploadFile] = File(..., description="CSV or XLSX files"),
    type: str = Form(...)
):
    """Upload classlist, gradesheet, or attendance for a class. Parses and saves all data to DB."""
    if not ObjectId.is_valid(class_id):
        raise HTTPException(status_code=404, detail="Class not found")
    if type not in ("gradesheet", "attendance", "classlist"):
        raise HTTPException(status_code=400, detail="Invalid upload type.")
    saved_files = []
    # classlist tracking
    add_summary = {"added": 0, "skipped": 0, "invalid": 0}
    added_students = []
    skipped_students = []
    invalid_students = []
    # gradesheet/attendance tracking
    updated_count = 0
    not_enrolled = []

    try:
        db = get_db()
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")

    if not db.classes.find_one({"_id": ObjectId(class_id)}):
        raise HTTPException(status_code=404, detail="Class not found")

    for upload in files:
        ext = os.path.splitext(upload.filename)[1].lower()
        if ext not in [".csv", ".xlsx"]:
            raise HTTPException(status_code=400, detail=f"Unsupported file type: {ext}")
        unique_name = f"{class_id}_{type}_{uuid.uuid4().hex}{ext}"
        dest = UPLOAD_DIR / unique_name
        with dest.open("wb") as buffer:
            shutil.copyfileobj(upload.file, buffer)
        saved_files.append(str(dest.name))

        try:
            rows = _parse_file_to_rows(dest)
        except Exception:
            raise HTTPException(status_code=400, detail=f"Failed to parse {ext} file.")

        if not rows:
            continue

        keys = list(rows[0].keys())
        email_col = _find_column(keys, ['email'])
        # Detect name columns for excluding from extra data
        _name_cols = set()
        for kw in ['first name', 'first_name', 'firstname', 'fname',
                    'middle ini', 'middle name', 'middle_name', 'middlename', 'mname',
                    'last name', 'last_name', 'lastname', 'lname', 'surname', 'name']:
            col = _find_column(keys, [kw])
            if col:
                _name_cols.add(col)

        if type == "classlist":
            for row in rows:
                # Determine email
                raw_email = row.get(email_col, '').strip() if email_col else ''
                if not raw_email:
                    # fallback: first column
                    raw_email = str(next(iter(row.values()), '')).strip()
                email = raw_email.lower()
                # Build full name from first/middle/last or single name column
                raw_name = _build_full_name(row, keys)

                if not email or '@' not in email:
                    add_summary['invalid'] += 1
                    invalid_students.append({"email": email, "name": raw_name})
                    continue

                # Build student data from ALL columns
                student_data = {"email": email}
                if raw_name:
                    student_data["name"] = raw_name
                for k, v in row.items():
                    if k == email_col or k in _name_cols or not v:
                        continue
                    student_data[k] = v
                # Upsert into students collection (save all data)
                db.students.update_one({"email": email}, {"$set": student_data}, upsert=True)

                # Create enrollment if not existing
                existing = db.enrollments.find_one({"class_id": class_id, "student_email": email})
                if existing:
                    add_summary['skipped'] += 1
                    skipped_students.append({"email": email, "name": raw_name or None})
                else:
                    db.enrollments.insert_one({"class_id": class_id, "student_email": email})
                    add_summary['added'] += 1
                    added_students.append({"email": email, "name": raw_name or None})

        elif type == "gradesheet":
            if not email_col:
                raise HTTPException(status_code=400, detail="Gradesheet must have an 'email' column to match students.")
            for row in rows:
                email = row.get(email_col, '').strip().lower()
                if not email:
                    continue
                enrollment = db.enrollments.find_one({"class_id": class_id, "student_email": email})
                if not enrollment:
                    not_enrolled.append(email)
                    continue
                update_data = {}
                for k, v in row.items():
                    if k == email_col or not v:
                        continue
                    # Try to detect GPA column
                    if 'gpa' in k:
                        try:
                            update_data['gpa'] = float(v)
                        except (ValueError, TypeError):
                            update_data[k] = v
                    else:
                        # Save all other columns as-is
                        update_data[k] = v
                if update_data:
                    db.enrollments.update_one(
                        {"class_id": class_id, "student_email": email},
                        {"$set": update_data}
                    )
                    updated_count += 1

        elif type == "attendance":
            if not email_col:
                raise HTTPException(status_code=400, detail="Attendance sheet must have an 'email' column to match students.")
            for row in rows:
                email = row.get(email_col, '').strip().lower()
                if not email:
                    continue
                enrollment = db.enrollments.find_one({"class_id": class_id, "student_email": email})
                if not enrollment:
                    not_enrolled.append(email)
                    continue
                update_data = {}
                for k, v in row.items():
                    if k == email_col or not v:
                        continue
                    # Try to detect attendance column
                    if 'attend' in k:
                        try:
                            update_data['attendance'] = float(v.replace('%', ''))
                        except (ValueError, TypeError):
                            update_data[k] = v
                    else:
                        update_data[k] = v
                if update_data:
                    db.enrollments.update_one(
                        {"class_id": class_id, "student_email": email},
                        {"$set": update_data}
                    )
                    updated_count += 1

    result = {"message": f"{type.capitalize()} file(s) uploaded and saved successfully.", "files": saved_files}
    if type == "classlist":
        result.update(add_summary)
        result["added_students"] = added_students
        result["skipped_students"] = skipped_students
        result["invalid_students"] = invalid_students
    else:
        result["updated"] = updated_count
        if not_enrolled:
            result["not_enrolled"] = not_enrolled
    return JSONResponse(result)


def _doc_to_class_response(doc, student_count: int = 0, at_risk_count: int = 0) -> dict:
    return {
        "id": str(doc["_id"]),
        "subject_code": doc["subject_code"],
        "subject_name": doc["subject_name"],
        "instructor_id": doc["instructor_id"],
        "student_count": student_count,
        "at_risk_count": at_risk_count,
    }


@router.get("/risk-alerts")
def list_instructor_risk_alerts(instructor_id: str):
    """List all medium/high risk students across the instructor's classes (for Risk Alerts page)."""
    try:
        db = get_db()
        classes_cursor = db.classes.find({"instructor_id": instructor_id}).sort("subject_code", 1)
        alerts = []
        for c in classes_cursor:
            class_id = str(c["_id"])
            subject_code = c.get("subject_code", "")
            subject_name = c.get("subject_name", "")
            cursor = db.enrollments.find(
                {"class_id": class_id, "risk": {"$in": ["High", "Medium"]}}
            ).sort("student_email", 1)
            for doc in cursor:
                alerts.append({
                    "student_email": doc["student_email"],
                    "risk": doc.get("risk"),
                    "class_id": class_id,
                    "subject_code": subject_code,
                    "subject_name": subject_name,
                })
        return alerts
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")


@router.get("/instructor-students")
def list_instructor_students(instructor_id: str):
    """List all students (enrollments) across the instructor's classes for the Student List page."""
    try:
        db = get_db()
        classes_cursor = db.classes.find({"instructor_id": instructor_id}).sort("subject_code", 1)
        rows = []
        for c in classes_cursor:
            class_id = str(c["_id"])
            subject_code = c.get("subject_code", "")
            subject_name = c.get("subject_name", "")
            cursor = db.enrollments.find({"class_id": class_id}).sort("student_email", 1)
            for doc in cursor:
                row = {
                    "student_email": doc["student_email"],
                    "class_id": class_id,
                    "subject_code": subject_code,
                    "subject_name": subject_name,
                }
                # attach student name if available
                try:
                    student_doc = db.students.find_one({"email": doc["student_email"]})
                    if student_doc and student_doc.get("name"):
                        row["student_name"] = student_doc.get("name")
                except Exception:
                    pass
                if doc.get("risk") is not None:
                    row["risk"] = doc["risk"]
                if doc.get("gpa") is not None:
                    row["gpa"] = doc["gpa"]
                if doc.get("attendance") is not None:
                    row["attendance"] = doc["attendance"]
                if doc.get("lms_activity") is not None:
                    row["lms_activity"] = doc["lms_activity"]
                rows.append(row)
        return rows
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")


@router.get("", response_model=list[ClassResponse])
def list_classes(instructor_id: str):
    """List all classes for an instructor."""
    try:
        db = get_db()
        cursor = db.classes.find({"instructor_id": instructor_id}).sort("subject_code", 1)
        classes = []
        for doc in cursor:
            class_id = str(doc["_id"])
            count = db.enrollments.count_documents({"class_id": class_id})
            at_risk = db.enrollments.count_documents(
                {"class_id": class_id, "risk": {"$in": ["High", "Medium"]}}
            )
            classes.append(_doc_to_class_response(doc, count, at_risk))
        return classes
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")


@router.get("/{class_id}", response_model=ClassResponse)
def get_class(class_id: str):
    """Get a single class by id."""
    try:
        db = get_db()
        if not ObjectId.is_valid(class_id):
            raise HTTPException(status_code=404, detail="Class not found")
        doc = db.classes.find_one({"_id": ObjectId(class_id)})
        if not doc:
            raise HTTPException(status_code=404, detail="Class not found")
        count = db.enrollments.count_documents({"class_id": class_id})
        at_risk = db.enrollments.count_documents(
            {"class_id": class_id, "risk": {"$in": ["High", "Medium"]}}
        )
        return _doc_to_class_response(doc, count, at_risk)
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")


@router.post("", response_model=ClassResponse, status_code=201)
def create_class(body: ClassCreate):
    """Create a new class (subject)."""
    try:
        db = get_db()
        doc = {
            "subject_code": body.subject_code.strip(),
            "subject_name": body.subject_name.strip(),
            "instructor_id": body.instructor_id.strip(),
        }
        result = db.classes.insert_one(doc)
        doc["_id"] = result.inserted_id
        return _doc_to_class_response(doc, 0)
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")


@router.get("/{class_id}/students")
def list_class_students(class_id: str):
    """List students enrolled in a class with optional academic/risk/flag data."""
    try:
        db = get_db()
        if not ObjectId.is_valid(class_id):
            raise HTTPException(status_code=404, detail="Class not found")
        if not db.classes.find_one({"_id": ObjectId(class_id)}):
            raise HTTPException(status_code=404, detail="Class not found")
        cursor = db.enrollments.find({"class_id": class_id}).sort("student_email", 1)
        out = []
        for doc in cursor:
            row = {"student_email": doc["student_email"]}
            # attach student name if available
            try:
                student_doc = db.students.find_one({"email": doc["student_email"]})
                if student_doc and student_doc.get("name"):
                    row["student_name"] = student_doc.get("name")
            except Exception:
                pass
            if doc.get("risk") is not None:
                row["risk"] = doc["risk"]
            if doc.get("gpa") is not None:
                row["gpa"] = doc["gpa"]
            if doc.get("attendance") is not None:
                row["attendance"] = doc["attendance"]
            if doc.get("lms_activity") is not None:
                row["lms_activity"] = doc["lms_activity"]
            if doc.get("flagged_for_mentoring") is not None:
                row["flagged_for_mentoring"] = doc["flagged_for_mentoring"]
            out.append(row)
        return out
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")


@router.get("/{class_id}/risk-summary")
def get_class_risk_summary(class_id: str):
    """Class-level risk summary: counts by risk level and list of at-risk students."""
    try:
        db = get_db()
        if not ObjectId.is_valid(class_id):
            raise HTTPException(status_code=404, detail="Class not found")
        if not db.classes.find_one({"_id": ObjectId(class_id)}):
            raise HTTPException(status_code=404, detail="Class not found")
        cursor = list(db.enrollments.find({"class_id": class_id}))
        total = len(cursor)
        high_risk = sum(1 for d in cursor if d.get("risk") == "High")
        medium_risk = sum(1 for d in cursor if d.get("risk") == "Medium")
        low_risk = sum(1 for d in cursor if d.get("risk") == "Low")
        at_risk_list = [
            {"student_email": d["student_email"], "risk": d.get("risk")}
            for d in cursor
            if d.get("risk") in ("High", "Medium", "Low")
        ]
        return {
            "total": total,
            "high_risk": high_risk,
            "medium_risk": medium_risk,
            "low_risk": low_risk,
            "at_risk_list": at_risk_list,
        }
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")


# Single-email add endpoint removed. Use batch add or classlist upload instead.


@router.post("/{class_id}/students/batch", status_code=201)
def batch_add_students_to_class(class_id: str, body: BatchAddStudentsRequest):
    """Add multiple students to a class by email list."""
    try:
        db = get_db()
        if not ObjectId.is_valid(class_id):
            raise HTTPException(status_code=404, detail="Class not found")
        if not db.classes.find_one({"_id": ObjectId(class_id)}):
            raise HTTPException(status_code=404, detail="Class not found")
        added = 0
        skipped = 0
        for raw in body.emails:
            email = raw.strip().lower()
            if not email:
                continue
            existing = db.enrollments.find_one({"class_id": class_id, "student_email": email})
            if existing:
                skipped += 1
                continue
            db.enrollments.insert_one({"class_id": class_id, "student_email": email})
            added += 1
        return {"message": "Batch add complete.", "added": added, "skipped": skipped}
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")


@router.patch("/{class_id}/students/{student_email:path}")
def update_enrollment(class_id: str, student_email: str, body: UpdateEnrollmentRequest):
    """Update academic indicators, risk, or flagged_for_mentoring for a student in the class."""
    try:
        db = get_db()
        if not ObjectId.is_valid(class_id):
            raise HTTPException(status_code=404, detail="Class not found")
        if not db.classes.find_one({"_id": ObjectId(class_id)}):
            raise HTTPException(status_code=404, detail="Class not found")
        email = student_email.strip().lower()
        doc = db.enrollments.find_one({"class_id": class_id, "student_email": email})
        if not doc:
            raise HTTPException(status_code=404, detail="Student not enrolled in this class.")
        payload = body.model_dump(exclude_unset=True)
        if not payload:
            return {"message": "No updates.", "student_email": email}
        db.enrollments.update_one(
            {"class_id": class_id, "student_email": email},
            {"$set": payload},
        )
        # When instructor flags a student for mentoring, set referred_at and notify AMU staff
        if payload.get("flagged_for_mentoring") is True:
            now = datetime.now(timezone.utc)
            db.enrollments.update_one(
                {"class_id": class_id, "student_email": email},
                {"$set": {"referred_at": now}},
            )
            class_doc = db.classes.find_one({"_id": ObjectId(class_id)})
            instructor_name = "Instructor"
            if class_doc and class_doc.get("instructor_id"):
                inst_doc = db.instructor.find_one({"_id": ObjectId(class_doc["instructor_id"])})
                if inst_doc and inst_doc.get("name"):
                    instructor_name = inst_doc["name"]
            subject_code = (class_doc or {}).get("subject_code") or "Class"
            subject_name = (class_doc or {}).get("subject_name") or ""
            class_label = f"{subject_code}" + (f": {subject_name}" if subject_name else "")
            now_str = now.strftime("%b %d, %H:%M UTC")
            db.notifications.insert_one({
                "role": "amu-staff",
                "title": "Student flagged by instructor",
                "body": f'Student {email} was flagged by {instructor_name} ({class_label}). Please review or assign a case.',
                "type": "alert",
                "time": now_str,
                "read": False,
            })
        return {"message": "Enrollment updated.", "student_email": email}
    except ServerSelectionTimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable.")

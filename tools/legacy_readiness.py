"""Read an authorized private SFP export locally. Print counts and issue codes only.
Requires openpyxl for XLSX. Never deploy this checker in the Telegram webhook.
"""
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
import json
import re
import sys


def clean(value):
    return '' if value is None else str(value).strip()


def num(value, cap, whole=False, floor=0):
    if isinstance(value, bool):
        return False
    try:
        x = Decimal(clean(value).replace(',', '.'))
        return (x.is_finite() and floor <= x <= cap
                and x == x.quantize(Decimal(1 if whole else '0.01')))
    except InvalidOperation:
        return False


def when(value):
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    for fmt in ('%Y-%m-%d', '%d.%m.%Y'):
        try:
            return datetime.strptime(clean(value), fmt).date()
        except ValueError:
            pass
    return None


def audit(tables, today):
    flags, counts = Counter(), Counter()
    people, users, keys, seen, settings, periods = {}, set(), set(), set(), {}, set()

    def rows(name, fields):
        if name not in tables:
            flags['MISSING_SHEET'] += 1
            return
        iterator = iter(tables[name])
        header = [clean(c) for c in next(iterator, ())]
        if any(header.count(key) != 1 for key in fields):
            flags['SCHEMA'] += 1
            return
        positions = [header.index(key) for key in fields]
        for row in iterator:
            out = [row[i] if i < len(row) else None for i in positions]
            if any(clean(v) for v in out):
                yield out

    def account(value, required=True):
        tg = clean(value)
        if not tg and not required:
            return
        if not re.fullmatch(r'[1-9][0-9]{4,15}', tg):
            flags['INVALID_OR_UNBOUND_ACCOUNT'] += 1
        elif tg in users:
            flags['ACCOUNT_REUSED'] += 1
        else:
            users.add(tg)

    for key, val in rows('Настройки', ['Ключ', 'Значение']):
        k = clean(key)
        if k in ('ADMIN_ID', 'TEAM_CHAT_ID'):
            if k in settings:
                flags['DUPLICATE_SETTING'] += 1
            settings[k] = clean(val)
    account(settings.get('ADMIN_ID'))
    if not re.fullmatch(r'-[1-9][0-9]{3,15}', settings.get('TEAM_CHAT_ID', '')):
        flags['MISSING_REPORT_GROUP'] += 1

    for sheet in ('Справочник', 'Наблюдатели'):
        staff = sheet == 'Справочник'
        cols = ['ID', 'Telegram_ID', 'Статус']
        cols += (['ФИО', 'Команда', 'Грейд', 'План_ECC', 'План_Meet', 'План_EA',
                  'План_Часы', 'Дата_старта', 'Дата_архива'] if staff else ['Показывать_ЗП'])
        for identifier, tg, status, *rest in rows(sheet, cols):
            k = clean(identifier)
            if not k or k in keys:
                flags['PROFILE_KEY'] += 1
                continue
            keys.add(k)
            active = clean(status) == 'Активен'
            if clean(status) not in ('Активен', 'Архив', 'Отключён', 'Удалён'):
                flags['UNKNOWN_STATUS'] += 1
            account(tg, required=active)
            if not active:
                counts['archived'] += 1
            if not staff:
                if active:
                    counts['observers'] += 1
                    if clean(rest[0]) != 'Нет':
                        flags['OBSERVER_PAY_REVIEW'] += 1
                continue
            name, team, grade, ecc, meet, ea, hours, start, end = rest
            start_date, end_date = when(start), when(end)
            if (not start_date or (active and clean(end)) or (not active and not end_date)
                    or (start_date and end_date and end_date < start_date)
                    or (start_date and start_date > today) or (end_date and end_date > today)):
                flags['STAFF_DATES'] += 1
            if not clean(name) or clean(team) not in ('B&B', 'IQOS') or clean(grade) not in ('Базовый','Уверенный','Мастер'):
                flags['STAFF_DATA'] += 1
            if not (all(num(v,100000,True,1) for v in (ecc,meet,ea)) and num(hours,744,False,Decimal('0.01'))):
                flags['STAFF_PLAN'] += 1
            people[k] = (clean(name).casefold(),clean(grade),start_date,end_date)
            if active:
                counts['employees'] += 1
    if not counts['employees']:
        flags['EMPTY_TEAM'] += 1

    for kind, sheet, tail in (
        ('daily', 'Отчёты', ['Дата','ECC','Meet','EA','Часы','Грейд']),
        ('official', 'Сверка_Офиц', ['Дата_среза','Офиц_ECC','Офиц_Meet','Офиц_EA','Офиц_Часы']),
        ('threshold', 'Трешхолды_YAP', ['GT_проц','TG_проц','Обзвон_проц','YAP_колво'])):
        for legacy_key, raw, name, year, month, *cells in rows(sheet,['Ключ','ID_сотр','ФИО','Год','Месяц']+tail):
            counts[kind] += 1
            k = clean(raw)
            if k not in people:
                flags['ORPHAN_RECORD'] += 1
                continue
            expected, grade, start, end = people[k]
            if clean(name).casefold() != expected:
                flags['HISTORY_NAME_REVIEW'] += 1
            ym = month.strftime('%Y-%m') if isinstance(month,date) else clean(month)
            if not re.fullmatch(r'20[0-9]{2}-(0[1-9]|1[0-2])',ym) or clean(year) != ym[:4] or ym > today.isoformat()[:7]:
                flags['PERIOD'] += 1
                continue
            periods.add((k, ym))
            if kind == 'threshold':
                key = (kind, k, ym)
                if (start and ym < start.isoformat()[:7]) or (end and ym > end.isoformat()[:7]):
                    flags['EMPLOYMENT_PERIOD'] += 1
                if any(not clean(v) for v in cells):
                    counts['incomplete_threshold_rows'] += 1
                if any(clean(v) and not num(v,100) for v in cells[:3]) or (clean(cells[3]) and not num(cells[3],1000,True)):
                    flags['THRESHOLD_FORMAT'] += 1
            else:
                day = when(cells[0])
                if not day or day > today or day.isoformat()[:7] != ym:
                    flags['REPORT_DATE'] += 1
                    continue
                if (start and day < start) or (end and (ym > end.isoformat()[:7] or (kind=='daily' and day > end))):
                    flags['EMPLOYMENT_PERIOD'] += 1
                key = (kind, k, day)
                if kind == 'daily' and clean(cells[5]) != grade:
                    counts['grade_history_to_verify'] += 1
                if not all(num(v,100000,True) for v in cells[1:4]) or not num(cells[4],24*(day.day if kind=='official' else 1)):
                    flags['METRICS'] += 1
            if clean(legacy_key) != f'{key[2]}|{k}':
                flags['RECORD_KEY_MISMATCH'] += 1
            if key in seen:
                flags['DUPLICATE_'+kind.upper()] += 1
            seen.add(key)

    if not counts['daily'] and not counts['official']:
        flags['NO_REPORTS'] += 1
    counts['months_missing_thresholds'] = sum(('threshold',k,m) not in seen for k,m in periods)
    counts['employee_months'] = len(periods)
    return {'decision':'STOP' if flags else 'REVIEW_SOURCE','issues':dict(flags),'counts':dict(counts)}


def from_workbook(path, today):
    from openpyxl import load_workbook
    wb = load_workbook(path, read_only=True, data_only=False, keep_links=False)
    try:
        sheets = {name:wb[name].iter_rows(values_only=True) for name in
                  ('Настройки','Справочник','Наблюдатели','Отчёты','Сверка_Офиц','Трешхолды_YAP')
                  if name in wb.sheetnames}
        return audit(sheets, today)
    finally:
        wb.close()


if __name__ == '__main__':
    try:
        if len(sys.argv) != 2:
            raise ValueError()
        summary = from_workbook(sys.argv[1],datetime.now(timezone(timedelta(hours=5))).date())
    except Exception:
        summary = {'decision':'STOP','issues':{'WORKBOOK_UNAVAILABLE':1}}
    print(json.dumps(summary,sort_keys=True))
    sys.exit(2 if summary['decision']=='STOP' else 0)

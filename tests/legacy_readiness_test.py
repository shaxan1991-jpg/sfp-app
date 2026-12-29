import copy
import json
import sys
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

from openpyxl import Workbook

sys.path.insert(0,str(Path(__file__).resolve().parents[1] / 'tools'))
from legacy_readiness import audit, from_workbook

DAY = date(2027,1,18)
BOOK = {
    'Настройки': [['Ключ','Значение'],['ADMIN_ID','123456'],['TEAM_CHAT_ID','-222222']],
    'Справочник': [
        ['ID','Telegram_ID','ФИО','Команда','Грейд','Статус','План_ECC','План_Meet',
         'План_EA','План_Часы','Дата_старта','Дата_архива'],
        ['E1','333333','One','IQOS','Базовый','Активен',400,72,12,126,date(2026,11,1),None],
        ['E2','444444','Two','B&B','Мастер','Архив',350,60,18,126,'01.11.2026','19.12.2026']],
    'Наблюдатели': [['ID','Telegram_ID','Статус','Показывать_ЗП'],['O1','555555','Активен','Нет']],
    'Отчёты': [['ID_сотр','ФИО','Год','Месяц','Дата','ECC','Meet','EA','Часы','Грейд'],
               ['E1','One',2026,'2026-12','2026-12-31',25,3,0,'7,50','Базовый']],
    'Сверка_Офиц': [['ID_сотр','ФИО','Год','Месяц','Дата_среза','Офиц_ECC','Офиц_Meet','Офиц_EA','Офиц_Часы','Время_ввода'],
                    ['E2','Two',2026,'2026-12',date(2026,12,31),250,45,15,110.5,'18.01.2027']],
    'Трешхолды_YAP': [['ID_сотр','ФИО','Год','Месяц','GT_проц','TG_проц','Обзвон_проц','YAP_колво'],
                      ['E2','Two',2026,'2026-12',None,30,50,0]]
}
for sheet, day in (('Отчёты','2026-12-31'),('Сверка_Офиц','2026-12-31'),('Трешхолды_YAP','2026-12')):
    BOOK[sheet][0].append('Ключ')
    BOOK[sheet][1].append(day+'|'+BOOK[sheet][1][0])


class SourceTests(unittest.TestCase):
    def test_actual_private_workbook_is_unchanged(self):
        with TemporaryDirectory() as directory:
            path = Path(directory)/'fixture.xlsx'
            wb = Workbook()
            wb.remove(wb.active)
            for key, data in BOOK.items():
                ws = wb.create_sheet(key)
                for row in data:
                    ws.append(row)
            wb.save(path)
            before = path.read_bytes()
            summary = from_workbook(path, DAY)
            self.assertEqual(path.read_bytes(),before)
            self.assertEqual(summary['decision'],'REVIEW_SOURCE')
            self.assertEqual(summary['counts']['archived'],1)
            self.assertEqual(summary['counts']['incomplete_threshold_rows'],1)
            self.assertEqual(summary['counts']['months_missing_thresholds'],1)
            self.assertEqual(summary['counts']['official'],1)
            self.assertNotRegex(json.dumps(summary),r'One|Two|333333|444444|E1|E2|123456')

    def test_stop_without_source_and_on_duplicate_rows(self):
        self.assertEqual(audit({}, DAY)['decision'],'STOP')
        for title in BOOK:
            bad = copy.deepcopy(BOOK)
            bad[title].append(bad[title][-1])
            with self.subTest(sheet=title):
                self.assertEqual(audit(bad,DAY)['decision'],'STOP')

    def test_block_ambiguous_bindings_and_bad_dates(self):
        for sheet,r,c,v,err in [
            ('Справочник',1,1,'123456','ACCOUNT_REUSED'),
            ('Справочник',2,1,'333333','ACCOUNT_REUSED'),
            ('Справочник',1,1,None,'INVALID_OR_UNBOUND_ACCOUNT'),
            ('Наблюдатели',1,1,'333333','ACCOUNT_REUSED'),
            ('Наблюдатели',1,3,'Да','OBSERVER_PAY_REVIEW'),
            ('Справочник',1,6,0,'STAFF_PLAN'),
            ('Отчёты',1,0,'E3','ORPHAN_RECORD'),
            ('Отчёты',1,1,'Two','HISTORY_NAME_REVIEW'),
            ('Отчёты',1,8,None,'METRICS'),
            ('Отчёты',1,8,24.5,'METRICS'),
            ('Отчёты',1,-1,'2026-12-31|E2','RECORD_KEY_MISMATCH'),
            ('Сверка_Офиц',1,-1,'2026-12-01|E2','RECORD_KEY_MISMATCH'),
            ('Трешхолды_YAP',1,-1,'2026-11|E2','RECORD_KEY_MISMATCH'),
            ('Трешхолды_YAP',1,3,'2026-10','EMPLOYMENT_PERIOD'),
            ('Сверка_Офиц',1,3,'2027-01','PERIOD'),
            ('Сверка_Офиц',1,4,'2027-01-01','REPORT_DATE'),
            ('Сверка_Офиц',1,4,'2026-12-01','METRICS'),
            ('Трешхолды_YAP',1,7,-1,'THRESHOLD_FORMAT'),
        ]:
            data = copy.deepcopy(BOOK)
            data[sheet][r][c]=v
            result = audit(data, DAY)
            with self.subTest(reason=err):
                self.assertEqual(result['decision'],'STOP')
                self.assertIn(err,result['issues'])

    def test_prior_grade_is_flagged_for_manual_reconciliation(self):
        book = copy.deepcopy(BOOK)
        book['Отчёты'][1][9]='Мастер'
        self.assertEqual(audit(book, DAY)['counts']['grade_history_to_verify'],1)


if __name__ == '__main__':
    unittest.main()

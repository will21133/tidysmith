// Example project: a small, realistically messy survey export, with the first few
// cleaning steps already recorded so the idea is visible straight away.
import { emptyProject, makeStep, type Project } from '../core/model.ts';
import { sourceFromColumns } from './importer.ts';

export function exampleProject(lang: 'en' | 'zh' = 'en'): Project {
  const zh = lang === 'zh';
  const p = emptyProject(zh ? '示例：问卷数据清洗' : 'Example: cleaning a survey export');
  const cities = zh
    ? ['北京', '北京市', ' 北京', '上海', '上海市', '上海', '广州', '广州 ', '深圳', '深圳市', '北京', '上海', '杭州', '杭州市', '北京', '上海', '南京', '北京', '上海', '广州']
    : ['New York', 'new york', 'New York ', 'Boston', 'boston', 'Boston', 'Chicago', 'Chicago ', 'Seattle', 'SEATTLE', 'New York', 'Boston', 'Austin', 'austin', 'New York', 'Boston', 'Denver', 'New-York', 'Boston', 'Chicago'];
  const names = zh
    ? ['王芳', '李伟', '张敏 ', '刘洋', '陈静', '杨磊', '赵强', '黄丽', '周杰', '吴婷', '徐明', '孙悦', '马超', '朱琳', '胡斌', '郭靖', '何静', '高峰', '林楠', '王芳']
    : ['Alice Chen', 'Ben Ortiz', 'Chloe Martin ', 'Daniel Kim', 'Emma Brown', 'Farid Haddad', 'Grace Lee', 'Hugo Silva', 'Isla Novak', 'Jack Wilson', 'Kara Singh', 'Liam Murphy', 'Maya Patel', 'Noah Fischer', 'Olivia Rossi', 'Pablo Diaz', 'Quinn Taylor', 'Ruth Cohen', 'Sam Okafor', 'Alice Chen'];
  const dates = ['2024-03-05', '05/03/2024', '2024/3/6', 'March 7, 2024', '2024年3月7日', '8 Mar 2024', '2024-03-08', '09/03/2024', '2024.3.10', '20240311', '2024-03-11', '12/03/2024', 'Mar 13 2024', '2024-03-13', '14-Mar-24', '2024/03/15', '2024-03-16', '17/03/2024', '2024-03-18', '2024-03-05'];
  const spend = zh
    ? ['¥1,200', '980', '1,050.50', 'N/A', '¥2,300', '760', '1.1万', '890', '', '1,480', '1,020', '930', '无', '1,760', '840', '1,300', '990', '1,150', '870', '¥1,200']
    : ['$1,200', '980', '1,050.50', 'N/A', '$2,300', '760', '1.1k', '890', '', '1,480', '1,020', '930', 'n/a', '1,760', '840', '1,300', '990', '1,150', '870', '$1,200'];
  const score = ['85%', '90 %', '78', '-', '92%', '88', '70%', '95', '81%', '', '77', '84%', '91', '68 %', '?', '86', '79%', '83', '90', '85%'];
  const hours = ['3.5 h', '2', '4', '2.5h', '6', '1.5', '3', '', '5 h', '2', '3.5', '4.5', '1', '2.5', '3', '7', '2', '4', '3.5', '3.5 h'];
  p.source = sourceFromColumns(zh ? '问卷导出.csv' : 'survey-export.csv', [
    { name: zh ? '姓名' : 'Name', values: names },
    { name: zh ? '城市' : 'City', values: cities },
    { name: zh ? '填写日期' : 'Date', values: dates },
    { name: zh ? '月支出' : 'Monthly spend', values: spend },
    { name: zh ? '满意度' : 'Satisfaction', values: score },
    { name: zh ? '每周时长' : 'Hours per week', values: hours },
  ]);
  p.steps = [makeStep({ op: 'trim' }), makeStep({ op: 'missing' })];
  return p;
}

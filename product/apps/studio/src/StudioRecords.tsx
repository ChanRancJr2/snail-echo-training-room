import { useState } from 'react';
import { Icon } from './Shell.tsx';
import { accuracy, modeLabel, recordDateLabel, recordTitle, type TrainingRecord } from './studio-data.ts';

export function StudioRecords({ records, onReport }: {
  records: readonly TrainingRecord[];
  onReport: (record: TrainingRecord) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('全部');
  const visible = records.filter(record => {
    const mode = modeLabel(record.mode);
    return (filter === '全部' || mode.startsWith(filter)) &&
      [recordTitle(record), record.partner, mode].some(value => value?.includes(query.trim()));
  });

  function exportRecords() {
    const cell = (value: string) => {
      const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const rows = [['训练主题', '日期', '参与者', '方式', '准确度'],
      ...visible.map(record => [recordTitle(record), recordDateLabel(record), record.partner ?? '', modeLabel(record.mode), accuracy(record)])];
    const blob = new Blob(['\uFEFF', rows.map(row => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '回声训练记录.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="page-wrap max-w-[1180px] pb-28">
    <div className="flex flex-wrap items-end justify-between gap-5">
      <div><p className="eyebrow">历史记录</p><h1 className="page-title mt-2">每一次练习，都有迹可循</h1><p className="mt-2 text-sm text-[#7d8782]">搜索、回看或整理你的训练记录。</p></div>
      <button className="secondary-button" onClick={exportRecords} disabled={!visible.length}><Icon name="download" size={16} />批量导出</button>
    </div>
    <div className="mt-8 flex flex-col gap-3 sm:flex-row">
      <label className="flex h-11 flex-1 items-center gap-3 rounded-xl border border-[#dce2dc] bg-white px-4">
        <Icon name="eye" size={17} className="text-[#8a938f]" /><input type="search" aria-label="搜索训练记录" value={query}
          onChange={event => setQuery(event.target.value)} className="w-full bg-transparent text-sm placeholder:text-[#767f79]" placeholder="搜索主题、参与者或训练方式" />
      </label>
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-[#e9ede9] p-1">{['全部', '双人练习', '双座位自练', '机器练习'].map(item =>
        <button key={item} onClick={() => setFilter(item)} aria-pressed={filter === item} className={`whitespace-nowrap rounded-lg px-3 py-2 text-[10px] ${filter === item ? 'bg-white font-medium text-[#236455] shadow-sm' : 'text-[#59655e]'}`}>{item}</button>)}</div>
    </div>
    <div className="mt-5 card overflow-hidden">
      <table className="w-full border-collapse text-left">
        <thead className="bg-[#f7f8f6] text-xs text-[#59655e]"><tr>
          <th scope="col" className="px-5 py-3">训练主题</th><th scope="col" className="hidden px-3 md:table-cell">参与者</th>
          <th scope="col" className="hidden px-3 md:table-cell">方式</th><th scope="col" className="px-3">准确度</th><th scope="col" className="hidden px-3 md:table-cell">差异</th>
        </tr></thead>
        <tbody className="divide-y divide-[#e8ebe7]">{visible.map(record => <tr key={record.id} className="hover:bg-[#fafbf8]">
          <td className="px-5 py-4"><button onClick={() => onReport(record)} className="text-left text-sm font-medium">{recordTitle(record)} <span className="sr-only">查看报告</span></button>
            <small className="mt-1 block text-[#65706b]">{recordDateLabel(record)}<span className="md:hidden"> · {modeLabel(record.mode)}</span></small>
          </td>
          <td className="hidden px-3 text-xs md:table-cell">{record.partner ?? '自己'}</td>
          <td className="hidden px-3 text-xs md:table-cell">{modeLabel(record.mode)}</td>
          <td className="px-3 text-sm font-semibold text-[#28705f]">{accuracy(record)}</td>
          <td className="hidden px-3 text-xs md:table-cell">{record.total != null && record.total > 0 && record.accurate != null ? `${record.total - record.accurate} 处` : '—'}</td>
        </tr>)}</tbody>
      </table>
      {!visible.length && <div className="py-20 text-center">
        <Icon name="calendar" size={26} className="mx-auto text-[#a4aca8]" />
        <p className="mt-3 text-sm text-[#65706b]">{records.length ? '没有找到相关训练记录' : '归档后可在这里回看训练'}</p>
        {records.length > 0 && <button onClick={() => { setQuery(''); setFilter('全部'); }} className="mt-3 text-button">清除筛选</button>}
      </div>}
    </div>
    <p className="mt-4 text-center text-[10px] text-[#65706b]">训练录音、转写和报告只有获授权的会话可以访问</p>
  </div>;
}

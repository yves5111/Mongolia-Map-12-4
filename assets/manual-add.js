(() => {
  'use strict';
  const form = document.getElementById('manual-add-form');
  if (!form) return;
  const fixedCompany = document.getElementById('manual-company').value;
  const status = document.getElementById('manual-add-status');
  const exportButton = document.getElementById('manual-export');
  const importInput = document.getElementById('manual-csv-file');
  const added = [];
  let serial = 0;
  function text(value) { return String(value == null ? '' : value).trim(); }
  function setStatus(message, problem) { status.textContent = message; status.style.color = problem ? '#b42318' : '#17603d'; }
  function createId() { serial += 1; return fixedCompany + '-MANUAL-' + String(Date.now()).slice(-8) + '-' + serial; }
  function addPoint(values) {
    const name = text(values.name); const company = text(values.company); const address = text(values.address); const lat = Number(values.lat); const lon = Number(values.lon);
    if (!name || !company || !address || !Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return { ok:false, message:'请完整填写名称、公司、有效纬度/经度和详细地址。' };
    if (company !== fixedCompany) return { ok:false, message:'此地图包仅接受 ' + fixedCompany + ' 的自提点数据。' };
    const point = { id:createId(), name, company, lat, lon, address, province:'', city:'', district:'', sourceRow:'manual', coordinateStatus:'manuallyAdded', locationKind:'coordinate', isManual:true };
    window.PICKUP_POINTS.push(point); added.push(point);
    document.getElementById('toggle-pickups').dispatchEvent(new Event('change'));
    exportButton.disabled = false;
    return { ok:true, point };
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    const result = addPoint({ name:document.getElementById('manual-name').value, company:fixedCompany, lat:document.getElementById('manual-lat').value, lon:document.getElementById('manual-lon').value, address:document.getElementById('manual-address').value });
    if (!result.ok) { setStatus(result.message, true); return; }
    form.reset(); document.getElementById('manual-company').value = fixedCompany;
    setStatus('已添加“' + result.point.name + '”，并在当前地图显示。', false);
  });
  function csvRow(line) { const values=[]; let value=''; let quoted=false; for (let i=0;i<line.length;i+=1) { const char=line[i]; if (char === '"') { if (quoted && line[i+1] === '"') { value += '"'; i+=1; } else quoted=!quoted; } else if (char === ',' && !quoted) { values.push(value); value=''; } else value += char; } values.push(value); return values.map(text); }
  importInput.addEventListener('change', async () => {
    const file = importInput.files && importInput.files[0]; if (!file) return;
    try {
      const lines = (await file.text()).replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n').filter(line => line.trim());
      if (lines.length < 2) throw new Error('CSV 至少需要表头和一行数据。');
      const headings = csvRow(lines[0]); const required=['自提点名称','公司','纬度','经度','详细地址']; const indexes=required.map(name => headings.indexOf(name));
      if (indexes.some(index => index < 0)) throw new Error('CSV 表头必须为：自提点名称、公司、纬度、经度、详细地址。');
      let success=0, failed=0; const reasons=[];
      lines.slice(1).forEach((line, index) => { const values=csvRow(line); const result=addPoint({name:values[indexes[0]],company:values[indexes[1]],lat:values[indexes[2]],lon:values[indexes[3]],address:values[indexes[4]]}); if(result.ok) success+=1; else {failed+=1; if(reasons.length<2) reasons.push('第'+(index+2)+'行：'+result.message);} });
      setStatus('CSV 已添加 ' + success + ' 个点' + (failed ? '；跳过 ' + failed + ' 个。' + reasons.join(' ') : '。'), failed > 0 && success === 0);
    } catch (error) { setStatus(error.message || 'CSV 读取失败。', true); }
    importInput.value = '';
  });
  function csvEscape(value) { const raw=String(value == null ? '' : value); return /[",\n]/.test(raw) ? '"' + raw.replace(/"/g, '""') + '"' : raw; }
  exportButton.addEventListener('click', () => { if (!added.length) return; const rows=[['自提点名称','公司','纬度','经度','详细地址'], ...added.map(point=>[point.name,point.company,point.lat,point.lon,point.address])]; const blob=new Blob(['\uFEFF'+rows.map(row=>row.map(csvEscape).join(',')).join('\n')],{type:'text/csv;charset=utf-8'}); const link=document.createElement('a'); link.href=URL.createObjectURL(blob); link.download=fixedCompany+'-新增自提点-'+new Date().toISOString().slice(0,10)+'.csv'; document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(link.href); });
})();

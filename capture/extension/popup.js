async function run() {
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
  const [{result}] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:captureSelection})
  if (!result || result.error) throw Error()
  const link = document.querySelector('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(result)],{type:'application/json'}))
  link.hidden = false
  document.querySelector('#status').textContent = '共 ' + result.text.length + ' 字符。' +
    (result.losses.length ? '转换提示 ' + result.losses.join('、') : '已提取文本和结构。')
}
run().catch(()=>{
  document.querySelector('#status').textContent = '无法采集。请在普通网页正文中选中较短内容后重试。'
})

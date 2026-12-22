import api from '@/lib/api';
import { showError } from './shared';

/** Saves a file the server sends to a signed-in user, such as a mark sheet PDF. */
export const downloadFile = async (url: string, fileName: string) => {
  try {
    const res = await api.get(url, { responseType: 'blob' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(res.data);
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  } catch (err) {
    showError(err, 'Could not download the file');
  }
};

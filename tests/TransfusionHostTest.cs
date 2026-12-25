using System;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

class JournalTest {
    static readonly string root = Path.Combine(Path.GetFullPath("dist"), "fillbars-test-"+Guid.NewGuid().ToString("N"));
    static readonly MethodInfo method = typeof(Host).GetMethod("Transfusions",BindingFlags.Static|BindingFlags.NonPublic);
    static string Call(string op,int number,string value,char episode='b') {
        var request = new Host.Request { site=new string('a',64),episode=new string(episode,64),
            op="transfusion-"+op,unit=number.ToString("D14") };
        var json = new JavaScriptSerializer();
        request.protocol=json.Serialize(new {request.episode,request.unit,id=value});
        return json.Serialize(method.Invoke(null,new object[]{root,request}));
    }
    static void Main(){
        try {
            var a=Task.Factory.StartNew(()=>Call("add",1,"alpha"));
            var b=Task.Factory.StartNew(()=>Call("add",1,"beta"));
            Task.WaitAll(a,b);
            if(a.Result.Contains("conflict")==b.Result.Contains("conflict"))throw new Exception("collision");
            var winner=a.Result.Contains("conflict")?"beta":"alpha";
            if(Call("add",1,winner).Contains("conflict"))throw new Exception("retry");
            Call("add",2,"other");
            var list=Call("list",0,"");
            if(!list.Contains(winner)||!list.Contains("other")||list.Contains(winner=="alpha"?"beta":"alpha")) throw new Exception("readback");
            if(Call("list",0,"",'c').Contains(winner)) throw new Exception("episode separation");
            Console.WriteLine("PASS concurrent writes, duplicate, retry, readback, separate admission");
        } finally {
            if(Directory.Exists(root))Directory.Delete(root,true);
        }
    }
}


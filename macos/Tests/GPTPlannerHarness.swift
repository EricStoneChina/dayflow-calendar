import Foundation

@main
struct GPTPlannerHarness {
    static func main() throws {
        let key = "sk-test-only-placeholder"
        let plan = "明天上午九点开会"
        let request = try GPTPlanner.request(text: plan, key: key, now: Date(timeIntervalSince1970: 1797220800))
        precondition(request.httpMethod == "POST" && request.url?.absoluteString == "https://api.openai.com/v1/responses")
        precondition(request.value(forHTTPHeaderField: "Authorization") == "Bearer " + key)
        let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String:Any]
        precondition(body["store"] as? Bool == false && body["input"] as? String == plan)
        precondition(!String(decoding: request.httpBody!, as: UTF8.self).contains(key))
        let format = (body["text"] as! [String:Any])["format"] as! [String:Any]
        precondition(format["strict"] as? Bool == true && format["type"] as? String == "json_schema")
        let sample = #"{"events":[{"title":"开会","start":"2026-12-15T09:00","end":"2026-12-15T10:00","allDay":false,"calendar":"work","repeat":"none","reminder":15,"location":"","notes":""}]}"#
        func response(_ text: String, type: String = "output_text", status: String = "completed") throws -> Data {
            try JSONSerialization.data(withJSONObject: ["status":status, "output":[["type":"reasoning"], ["type":"message","content":[["type":type,"text":text]]]]])
        }
        let decoded = try GPTPlanner.decode(try response(sample), status: 200)
        precondition(decoded == sample)
        let bad: [(Data, Int)] = [
            (try response(sample,status:"incomplete"),200), (try response(sample,type:"refusal"),200),
            (try response("malformed"),200), (Data(key.utf8),401), (Data(key.utf8),429),
            (try response(#"{"events":[]}"#),200), (Data(),503)
        ]
        for (data,status) in bad {
            do { _ = try GPTPlanner.decode(data,status:status); fatalError("Accepted invalid response") }
            catch { precondition(!error.localizedDescription.contains(key)) }
        }
        for value in ["  ", String(repeating: "a",count:5001)] {
            do { _ = try GPTPlanner.request(text:value,key:key,now:Date()); fatalError("Accepted invalid request") }
            catch { precondition(!error.localizedDescription.contains(key)) }
        }
        print("GPT request, schema, success, refusal, empty, incomplete, invalid and HTTP error checks passed")
    }
}
